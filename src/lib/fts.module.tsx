'use client';

import { Charset, Document, IndexedDB } from 'flexsearch';

type ToolSearchDocument = {
    id: string;
    name: string;
    domain?: string;
    description?: string;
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

const searchIndex = new Document<ToolSearchDocument, false, IndexedDB>({
    tokenize: 'bidirectional',
    encoder: Charset.Normalize,
    resolution: 9,
    id: 'id',
    document: {
        index: [
            { field: 'name' },
            { field: 'domain', resolution: 3 },
            { field: 'description', resolution: 3 },
        ],
    },
});
const searchIndexStorage = new IndexedDB('Nootin-tool-search');

let searchIndexReady: Promise<void> | null = null;
let searchWorker: Worker | null = null;
let nextSearchRequestId = 0;
const pendingSearchRequests = new Map<
    number,
    { resolve: (ids: string[]) => void; reject: (error: Error) => void }
>();

function getErrorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function ensureSearchIndexReady(): Promise<void> {
    if (!searchIndexReady) {
        searchIndexReady = searchIndex.mount(searchIndexStorage).catch((error: unknown) => {
            searchIndexReady = null;
            throw error;
        });
    }
    return searchIndexReady;
}

async function handleIndexRequest(
    worker: Worker,
    request: Extract<WorkerResponse, { type: 'index-document' | 'search-index' }>,
): Promise<void> {
    try {
        await ensureSearchIndexReady();

        if (request.type === 'index-document') {
            await searchIndex.addAsync(request.document);
            worker.postMessage({
                type: 'operation-success',
                operationId: request.operationId,
            } satisfies WorkerRequest);
            return;
        }

        const results = await searchIndex.searchAsync(request.query);
        const ids = Array.from(new Set(
            results.flatMap(({ result }) => result)
                .filter((id): id is string => typeof id === 'string'),
        ));
        worker.postMessage({
            type: 'operation-success',
            operationId: request.operationId,
            ids,
        } satisfies WorkerRequest);
    } catch (error) {
        worker.postMessage({
            type: 'operation-failure',
            operationId: request.operationId,
            error: getErrorMessage(error),
        } satisfies WorkerRequest);
    }
}

function rejectPendingSearches(worker: Worker, error: Error): void {
    if (searchWorker === worker) searchWorker = null;
    worker.terminate();
    for (const [requestId, pending] of pendingSearchRequests) {
        pending.reject(error);
        pendingSearchRequests.delete(requestId);
    }
}

function getSearchWorker(): Worker {
    if (searchWorker) return searchWorker;

    const worker = new Worker(new URL('./fts.module.worker.ts', import.meta.url), {
        type: 'module',
    });

    worker.addEventListener('message', (event: MessageEvent<WorkerResponse>) => {
        const response = event.data;
        if (response.type === 'index-document' || response.type === 'search-index') {
            void handleIndexRequest(worker, response);
            return;
        }

        if (response.type === 'sync-error') {
            console.error(
                `Échec de l’indexation FlexSearch de l’outil ${response.id} (tentative ${response.attempts}).`,
                response.error,
            );
            return;
        }

        const pending = pendingSearchRequests.get(response.requestId);
        if (!pending) return;
        pendingSearchRequests.delete(response.requestId);

        if (response.type === 'search-result') {
            pending.resolve(response.ids);
        } else {
            pending.reject(new Error(response.error));
        }
    });

    worker.addEventListener('error', (event: ErrorEvent) => {
        console.error('Le worker FTS a échoué.', event.message);
        rejectPendingSearches(worker, new Error('Le worker de recherche FTS s’est arrêté.'));
    });
    worker.addEventListener('messageerror', () => {
        console.error('Le worker FTS a reçu un message illisible.');
        rejectPendingSearches(worker, new Error('Le worker FTS a reçu un message illisible.'));
    });

    searchWorker = worker;
    return worker;
}

export function wakeFtsWorker(): void {
    try {
        getSearchWorker().postMessage({ type: 'wake' } satisfies WorkerRequest);
    } catch (error) {
        console.error('Impossible de démarrer le worker FTS.', error);
    }
}

export function searchWithFtsWorker(query: string): Promise<string[]> {
    const worker = getSearchWorker();
    const requestId = ++nextSearchRequestId;

    return new Promise((resolve, reject) => {
        pendingSearchRequests.set(requestId, { resolve, reject });
        try {
            worker.postMessage({
                type: 'search',
                requestId,
                query,
            } satisfies WorkerRequest);
        } catch (error) {
            pendingSearchRequests.delete(requestId);
            reject(error instanceof Error ? error : new Error(String(error)));
        }
    });
}
