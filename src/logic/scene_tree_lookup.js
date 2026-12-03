// Lookups in the published scene tree (`published.nodeTree` / `assetTree`).

/**
 * Finds the entry matching a predicate, returning it plus the keys of its
 * ancestors (so they can be expanded to reveal it).
 * @param {import("./viewer_store.js").SceneTreeNode[]} entries
 * @param {(entry: import("./viewer_store.js").SceneTreeNode) => boolean} matches
 * @returns {{entry: import("./viewer_store.js").SceneTreeNode, ancestors: string[]} | undefined}
 */
function findEntry(entries, matches, ancestors = []) {
    for (const entry of entries) {
        if (matches(entry)) {
            return { entry, ancestors };
        }
        const found = findEntry(entry.children, matches, [...ancestors, entry.key]);
        if (found !== undefined) {
            return found;
        }
    }
    return undefined;
}

/** Finds the entry whose `focus` is the given renderer node. */
export function findEntryByFocus(entries, node) {
    return findEntry(entries, (entry) => entry.focus === node);
}

/** Finds the entry with the given key. Keys are index paths, so they are stable across reloads. */
export function findEntryByKey(entries, key) {
    return findEntry(entries, (entry) => entry.key === key);
}
