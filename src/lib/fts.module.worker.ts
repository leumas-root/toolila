import { openDB } from 'idb';

type ToolSearchDocument = {
    id: string;
    name: string;
    domain?: string;
    description?: string;
};

type SearchSyncQueueEntry = {
    id: string;
    revision: string;
    attempts: number;
    nextAttemptAt: number;
    lastError: string | null;
};

type WorkerRequest =
    | { type: 'wake' }
    | { type: 'search'; requestId: number; query: string }
    | { type: 'operation-success'; operationId: number; ids?: string[] }
    | { type: 'operation-failure'; operationId: number; error: string };

type WorkerResponse =
    | { type: 'index-document'; operationId: number; document: ToolSearchDocument }
    | { type: 'search-index'; operationId: number; query: string }
    | { type: 'search-result'; requestId: number; ids: string[] }
    | { type: 'search-error'; requestId: number; error: string }
    | { type: 'sync-error'; id: string; attempts: number; error: string };

const SOURCE_DB_NAME = 'Nootin';
const SOURCE_DB_VERSION = 3;
const QUEUE_STORE = 'search_sync_queue';
const TOOL_STORE = 'personals';
const MAX_RETRY_DELAY = 5 * 60 * 1000;

const workerScope = self as typeof self & {
    postMessage(message: WorkerResponse): void;
};

let nextOperationId = 0;
let sourceDbPromise: ReturnType<typeof openDB> | null = null;
let workTimer: ReturnType<typeof setTimeout> | null = null;
let isProcessing = false;
const pendingOperations = new Map<
    number,
    { resolve: (ids?: string[]) => void; reject: (error: Error) => void }
>();

function getErrorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function openSourceDatabase() {
    if (!sourceDbPromise) {
        sourceDbPromise = openDB(SOURCE_DB_NAME, SOURCE_DB_VERSION).catch((error: unknown) => {
            sourceDbPromise = null;
            throw error;
        });
    }
    return sourceDbPromise;
}

function requestMainThread(
    request:
        | { type: 'index-document'; document: ToolSearchDocument }
        | { type: 'search-index'; query: string },
): Promise<string[] | undefined> {
    const operationId = ++nextOperationId;

    return new Promise((resolve, reject) => {
        pendingOperations.set(operationId, { resolve, reject });
        try {
            workerScope.postMessage({ ...request, operationId });
        } catch (error) {
            pendingOperations.delete(operationId);
            reject(error instanceof Error ? error : new Error(String(error)));
        }
    });
}

async function indexDocument(document: ToolSearchDocument): Promise<void> {
    await requestMainThread({ type: 'index-document', document });
}

async function searchIndex(query: string): Promise<string[]> {
    const ids = await requestMainThread({ type: 'search-index', query });
    if (!ids) throw new Error('La recherche FTS n’a retourné aucun identifiant.');
    return ids;
}

function scheduleWork(delay: number | null): void {
    if (workTimer !== null) {
        clearTimeout(workTimer);
        workTimer = null;
    }
    if (delay === null) return;

    workTimer = setTimeout(() => {
        workTimer = null;
        void processNextQueueEntry();
    }, Math.max(0, delay));
}

async function getNextQueueEntry(): Promise<SearchSyncQueueEntry | null> {
    const database = await openSourceDatabase();
    const transaction = database.transaction(QUEUE_STORE, 'readonly');
    const queueIndex = transaction.store.index('nextAttemptAt');
    const now = Date.now();
    const dueEntries = await queueIndex.getAll(IDBKeyRange.upperBound(now), 1);
    if (dueEntries.length) {
        await transaction.done;
        return dueEntries[0] as SearchSyncQueueEntry;
    }

    const nextEntries = await queueIndex.getAll(undefined, 1);
    await transaction.done;
    if (!nextEntries.length) return null;
    return nextEntries[0] as SearchSyncQueueEntry;
}

async function removeQueueEntryIfUnchanged(entry: SearchSyncQueueEntry): Promise<void> {
    const database = await openSourceDatabase();
    const transaction = database.transaction(QUEUE_STORE, 'readwrite');
    const current = await transaction.store.get(entry.id) as SearchSyncQueueEntry | undefined;
    if (current?.revision === entry.revision) {
        await transaction.store.delete(entry.id);
    }
    await transaction.done;
}

async function deferQueueEntry(entry: SearchSyncQueueEntry, error: unknown): Promise<number> {
    const database = await openSourceDatabase();
    const transaction = database.transaction(QUEUE_STORE, 'readwrite');
    const current = await transaction.store.get(entry.id) as SearchSyncQueueEntry | undefined;
    let retryDelay = 1000;

    if (current?.revision === entry.revision) {
        const attempts = current.attempts + 1;
        retryDelay = Math.min(1000 * (2 ** Math.min(attempts - 1, 8)), MAX_RETRY_DELAY);
        await transaction.store.put({
            ...current,
            attempts,
            nextAttemptAt: Date.now() + retryDelay,
            lastError: getErrorMessage(error),
        } satisfies SearchSyncQueueEntry);
        workerScope.postMessage({
            type: 'sync-error',
            id: entry.id,
            attempts,
            error: getErrorMessage(error),
        });
    }

    await transaction.done;
    return retryDelay;
}

function toSearchDocument(record: unknown): ToolSearchDocument {
    if (!record || typeof record !== 'object') {
        throw new Error('L’enregistrement local n’est pas un objet valide.');
    }

    const values = record as Record<string, unknown>;
    if (typeof values.id !== 'string' || typeof values.name_tool !== 'string') {
        throw new Error('L’outil local doit contenir un id et un name_tool valides.');
    }

    const domain = values.url_root_tool ?? values.link_tool;
    return {
        id: values.id,
        name: values.name_tool,
        ...(typeof domain === 'string' && domain ? { domain } : {}),
        ...(typeof values.description === 'string' && values.description
            ? { description: values.description }
            : {}),
    };
}

async function processNextQueueEntry(): Promise<void> {
    if (isProcessing) return;
    isProcessing = true;

    let nextDelay: number | null = null;
    try {
        const entry = await getNextQueueEntry();
        if (!entry) {
            nextDelay = null;
            return;
        }

        if (entry.nextAttemptAt > Date.now()) {
            nextDelay = entry.nextAttemptAt - Date.now();
            return;
        }

        const database = await openSourceDatabase();
        const record = await database.get(TOOL_STORE, entry.id);
        if (record === undefined) {
            await removeQueueEntryIfUnchanged(entry);
            nextDelay = 0;
            return;
        }

        await indexDocument(toSearchDocument(record));
        await removeQueueEntryIfUnchanged(entry);
        nextDelay = 0;
    } catch (error) {
        console.error('Échec du traitement de la file de synchronisation FlexSearch.', error);
        try {
            const entry = await getNextQueueEntry();
            if (entry) {
                nextDelay = entry.nextAttemptAt > Date.now()
                    ? entry.nextAttemptAt - Date.now()
                    : await deferQueueEntry(entry, error);
            }
        } catch (queueError) {
            console.error('Impossible de mettre à jour la file de synchronisation FlexSearch.', queueError);
            nextDelay = 5000;
        }
    } finally {
        isProcessing = false;
        scheduleWork(nextDelay);
    }
}

async function handleSearch(requestId: number, query: string): Promise<void> {
    try {
        const ids = await searchIndex(query);
        workerScope.postMessage({ type: 'search-result', requestId, ids });
    } catch (error) {
        workerScope.postMessage({
            type: 'search-error',
            requestId,
            error: getErrorMessage(error),
        });
    }
}

workerScope.addEventListener('message', (event: MessageEvent<WorkerRequest>) => {
    const request = event.data;
    if (request.type === 'operation-success' || request.type === 'operation-failure') {
        const pending = pendingOperations.get(request.operationId);
        if (!pending) return;
        pendingOperations.delete(request.operationId);

        if (request.type === 'operation-success') {
            pending.resolve(request.ids);
        } else {
            pending.reject(new Error(request.error));
        }
        return;
    }

    if (request.type === 'wake') {
        scheduleWork(0);
        return;
    }

    void handleSearch(request.requestId, request.query);
});
