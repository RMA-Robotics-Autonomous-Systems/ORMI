/**
 * Checking a new map's name before it is sent to the C2.
 *
 * The C2's db server stores each map's features in a collection derived from
 * its name, and two names that fold to the same collection ("Test" and
 * "test", "My Map" and "my-map") are refused with a 409
 * `MAP_COLLECTION_EXISTS`. Folding the same way here lets the New map dialog
 * say which existing map a name collides with before anything is sent.
 *
 * Pure and React-free.
 */

/** A map as the registry lists it: its name, and its collection when known. */
export interface MapNameEntry {
	name: string;
	collection?: string;
}

/**
 * The db server's collection for a map name. Mirrors `collectionForName` in
 * MAF's `mongodb-server.js` exactly: trim, lower-case, every run of
 * characters outside `[a-z0-9_]` becomes one `_`, leading and trailing `_`
 * are dropped, and the result is prefixed `map_`.
 *
 * @param name - The map name, as typed.
 * @returns The collection name the C2 would use.
 */
export function mapCollectionForName(name: string): string {
	return `map_${name
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9_]+/g, "_")
		.replace(/^_+|_+$/g, "")}`;
}

/** The outcome of {@link checkNewMapName}. */
export type NewMapNameCheck =
	| { ok: true; name: string }
	| { ok: false; reason: "empty" }
	| { ok: false; reason: "exists"; existing: string };

/**
 * Whether a typed name can be created next to the maps already listed.
 *
 * An existing map's stored `collection` is compared when the registry
 * carries one (it is what the C2 compares); otherwise its name is folded.
 *
 * @param raw - The name as typed; surrounding whitespace is ignored, as the
 *   C2 ignores it.
 * @param maps - The maps the registry lists.
 * @returns The trimmed name when it can be created; otherwise why not, and
 *   for a collision the name of the existing map it matches.
 */
export function checkNewMapName(
	raw: string,
	maps: readonly MapNameEntry[],
): NewMapNameCheck {
	const name = raw.trim();
	if (!name) return { ok: false, reason: "empty" };
	const collection = mapCollectionForName(name);
	const clash = maps.find(
		(m) =>
			m.name.trim() === name ||
			(m.collection ?? mapCollectionForName(m.name)) === collection,
	);
	return clash
		? { ok: false, reason: "exists", existing: clash.name }
		: { ok: true, name };
}

/**
 * The sentence the dialog shows for a name that cannot be created, or null
 * when there is nothing to say (a valid name, or an empty field, which only
 * disables Create).
 *
 * @param check - The result of {@link checkNewMapName}.
 * @returns The message, or null.
 */
export function newMapNameMessage(check: NewMapNameCheck): string | null {
	if (check.ok || check.reason === "empty") return null;
	return `A map named “${check.existing}” already exists.`;
}
