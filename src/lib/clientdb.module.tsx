'use client';

import { openDB, unwrap, wrap } from 'idb';
import { searchWithFtsWorker, wakeFtsWorker } from './fts.module';

const NOOTIN_DB_VERSION = 3;
const NOOTIN_STORES = [
    { name: 'personals', key: 'id', indexes: ['name_tool', 'id'] },
    { name: 'remote', key: 'id', indexes: ['name_tool', 'id'] },
    { name: 'search_sync_queue', key: 'id', indexes: ['nextAttemptAt'] },
] as const;

type SearchSyncQueueEntry = {
    id: string;
    revision: string;
    attempts: number;
    nextAttemptAt: number;
    lastError: string | null;
};

function createSearchQueueEntry(id: string): SearchSyncQueueEntry {
    return {
        id,
        revision: crypto.randomUUID(),
        attempts: 0,
        nextAttemptAt: 0,
        lastError: null,
    };
}

type InsertResult<T> = {
    error: string | null;
    data: T[] | null;
};

type UpdateResult<T> = {
    error: string | null;
    data: T | null;
};

export type ClientDbProps<T extends object> = {
    db: IDBDatabase | null;
    data: T[] | null;
    error: string | null;
    store: string | null;
    init: (storeName: string, key: string, indexes: string[]) => Promise<ClientDbProps<T>>;
    close: () => void;
    insert: (data?: T[]) => Promise<InsertResult<T>>;
    find: (data?: string) => Promise<InsertResult<T>>;
    get: (keys?: string[]) => Promise<ClientDbProps<T>>;
    all: () => Promise<IDBValidKey[] | null>;
    update: (key: IDBValidKey, changes: Partial<T>) => Promise<UpdateResult<T>>;
};

function ensureObjectStore(
    db: IDBDatabase,
    transaction: IDBTransaction,
    storeName: string,
    key: string,
    indexes: readonly string[],
) {
    const objectStore = db.objectStoreNames.contains(storeName)
        ? transaction.objectStore(storeName)
        : db.createObjectStore(storeName, { keyPath: key });

    for (const index of indexes) {
        if (!objectStore.indexNames.contains(index)) {
            objectStore.createIndex(index, index, { unique: false });
        }
    }
    return objectStore;
}

export function clientDb<T extends object = Record<string, unknown>>(name: string): ClientDbProps<T> {
    
    
    const clientDbStore: ClientDbProps<T> = {
        db: null,
        data: null,
        error: null,
        store: null,
        async init(storeName, key, indexes) {
            const version = name === 'Nootin' ? NOOTIN_DB_VERSION : 1;
            const database = await openDB(name, version, {
                upgrade(database, oldVersion, _newVersion, upgradeTransaction) {
                    const db = unwrap(database);
                    const transaction = unwrap(upgradeTransaction);
                    if (name === 'Nootin') {
                        const hadQueueStore = db.objectStoreNames.contains('search_sync_queue');
                        for (const store of NOOTIN_STORES) {
                            ensureObjectStore(
                                db,
                                transaction,
                                store.name,
                                store.key,
                                store.indexes,
                            );
                        }

                        if (oldVersion < 3 && !hadQueueStore && db.objectStoreNames.contains('personals')) {
                            const queueStore = transaction.objectStore('search_sync_queue');
                            const cursorRequest = transaction.objectStore('personals').openCursor();
                            cursorRequest.onsuccess = () => {
                                const cursor = cursorRequest.result;
                                if (!cursor) return;
                                const record = cursor.value as { id?: unknown };
                                if (typeof record.id === 'string') {
                                    queueStore.put({
                                        id: record.id,
                                        revision: 'initial-index-v3',
                                        attempts: 0,
                                        nextAttemptAt: 0,
                                        lastError: null,
                                    } satisfies SearchSyncQueueEntry);
                                }
                                cursor.continue();
                            };
                        }
                    }

                    ensureObjectStore(db, transaction, storeName, key, indexes);
                },
            });

            this.db = unwrap(database);
            this.store = storeName;
            if (name === 'Nootin') wakeFtsWorker();
            return this;
        },
        close() {
            this.db?.close();
            this.db = null;
        },
        async insert(records) {
            if (this.error) return { error: this.error, data: this.data };
            if (!this.db || !this.store) {
                this.error = 'Enregistrement local indisponible.';
                return { error: this.error, data: this.data };
            }
            if (!records) return { error: null, data: this.data };

            try {
                const stores = this.store === 'personals'
                    ? [this.store, 'search_sync_queue']
                    : this.store;
                const transaction = wrap(this.db).transaction(stores, 'readwrite');
                const objectStore = transaction.objectStore(this.store);
                for (const record of records) {
                    await objectStore.add(record);
                    if (this.store === 'personals') {
                        const recordId = Object.fromEntries(Object.entries(record)).id;
                        if (typeof recordId !== 'string') {
                            
                            throw new Error('Un outil personnel doit posséder un id texte pour être indexé.');
                        }
                        transaction.objectStore('search_sync_queue').put(
                            createSearchQueueEntry(recordId),
                        );
                    }
                }
                await transaction.done;

                this.data = records;
                if (this.store === 'personals') wakeFtsWorker();
                return { error: null, data: this.data };
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                this.error = `L'insertion des enregistrements a échoué. ${message}`;
                console.error(this.error, error);
                return { error: this.error, data: null };
            }
        },
        async get(keys) {
            if (this.error || !this.db || !this.store) {
                if (!this.error) this.error = 'Le stockage local est indisponible.';
                return this;
            }

            try {
                const database = wrap(this.db);
                if (!keys || keys.length === 0) {
                    this.data = await database.getAll(this.store) as T[];
                    return this;
                }

                const storeName = this.store;
                const records = await Promise.all(
                    keys.map((key) => database.get(storeName, key)),
                );
                this.data = records.filter((record) => record !== undefined) as T[];
                return this;
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                this.error = `La récupération des enregistrements a échoué. ${message}`;
                console.error(this.error, error);
                return this;
            }
        },
        async all() {
            if (this.error || !this.db || !this.store) {
                if (!this.error) this.error = 'Le stockage local est indisponible.';
                return null;
            }

            try {
                return await wrap(this.db).getAllKeys(this.store);
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                console.error(`La récupération des clés a échoué. ${message}`, error);
                return null;
            }
        },
        async update(key, changes) {
            if (this.error) return { error: this.error, data: null };
            if (!this.db || !this.store) {
                return { error: 'La mise à jour locale est indisponible.', data: null };
            }

            try {
                const stores = this.store === 'personals'
                    ? [this.store, 'search_sync_queue']
                    : this.store;
                const transaction = wrap(this.db).transaction(stores, 'readwrite');
                const objectStore = transaction.objectStore(this.store);
                const record = await objectStore.get(key) as T | undefined;
                if (!record) {
                    await transaction.done;
                    return { error: 'La mise à jour a échoué. Aucun enregistrement ne correspond à cette clé.',
                         data: null };
                }

                const updatedRecord = Object.assign(record, changes);
                await objectStore.put(updatedRecord);
                if (this.store === 'personals') {
                    if (typeof key !== 'string') {
                        throw new Error('La clé d’un outil personnel doit être une chaîne.');
                    }
                    transaction.objectStore('search_sync_queue').put(
                        createSearchQueueEntry(key),
                    );
                }
                await transaction.done;
                this.data = null;
                if (this.store === 'personals') wakeFtsWorker();
                return { error: null, data: updatedRecord };
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                console.error(`La mise à jour de l'enregistrement a échoué. ${message}`, error);
                return { error: `La mise à jour de l'enregistrement a échoué. ${message}`, data: null };
            }
        },
        async find(data) {
            if (this.error) return { error: this.error, data: null };
            if (!this.db || !this.store) {
                return { error: 'La mise à jour locale est indisponible.', data: null };
            }
            const query = data?.trim();
            if (!query) return { error: 'Veuillez saisir', data: null };
            if (this.store !== 'personals') {
                return {
                    error: 'La recherche FlexSearch est disponible uniquement pour les outils personnels.',
                    data: null,
                };
            }

            try {
                const matchingIds = await searchWithFtsWorker(query);

                if (matchingIds.length === 0) {
                    return { error: null, data: [] };
                }

                const transaction = wrap(this.db).transaction(this.store, 'readonly');
                const records = await Promise.all(
                    matchingIds.map((id) => transaction.store.get(id)),
                );
                await transaction.done;

                return {
                    error: null,
                    data: records.filter((record) => record !== undefined) as T[],
                };
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                const errorMessage = 'La recherche locale FlexSearch a échoué.';

                console.error(`${errorMessage} ${message}`, error);

                return {
                    error: errorMessage,
                    data: null,
                };
            }
        },
    };

    return clientDbStore;
}
