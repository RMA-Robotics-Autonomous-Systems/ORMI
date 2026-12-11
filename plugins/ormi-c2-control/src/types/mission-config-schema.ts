import type { JsonSchema7, UISchemaElement } from "@jsonforms/core";

/**
 * JSON Schema + UI schema for the DEEP OPTIONAL portion of a mission config.
 *
 * Scope: `objective.arrival_time`, the one optional block no bespoke authoring
 * surface handles directly. Vehicle allocation, behavior and objective
 * geometries are bespoke React on the mission map and the graph editor.
 *
 * ⚠ CURRENTLY UNRENDERED. This was the "Advanced (optional)" JSON-Forms block
 * of the mission-editor widget, which was removed as redundant with the
 * behaviour-graph editor (2026-09-22). Nothing in the product renders it now,
 * so `objective.arrival_time` has NO operator surface; it is only preserved
 * across a save by `mergeStoredMission`. It is kept here, intact and exported,
 * so the block can be re-homed without being rewritten.
 *
 * The `transit` and `start` blocks (vehicle constraints, formation,
 * optimisation weights) are gone from this schema and from the model: nothing
 * in the C2 reads them (see `RETIRED_MISSION_KEYS` in `c2-types.ts`).
 *
 * Derived from the `MissionObjective` TS type in `c2-types.ts` (NOT from
 * `c2.mission.init`'s requestSchema). Field semantics are enforced separately
 * by `mission-config-validation.ts`; this schema is purely for form rendering,
 * so it keeps fields optional and leans on the validator for the hard rules.
 */

/**
 * Shared schema for a `MissionTime` block. `format: "date-time"` makes
 * JSON-Forms render a date+time picker (ShadcnDateTimeControl, which emits a
 * full ISO-8601 string via `toISOString()`) instead of a raw text field — the
 * operator never types ISO-8601 by hand.
 */
const missionTimeSchema: JsonSchema7 = {
	type: "object",
	properties: {
		earliest: {
			type: "string",
			format: "date-time",
			title: "Earliest",
			description: "Do not act before this time.",
		},
		target: {
			type: "string",
			format: "date-time",
			title: "Target",
		},
		latest: {
			type: "string",
			format: "date-time",
			title: "Latest",
			description: "Must not be later than this time.",
		},
	},
};

/**
 * JSON Schema for the advanced (deep-optional) mission-config blocks.
 *
 * Binds a SUBSET of the draft (`{ arrival_time }`), with changes written back
 * via an objective merge. No widget renders it at present; see the module
 * header.
 */
export const missionAdvancedSchema: JsonSchema7 = {
	type: "object",
	properties: {
		arrival_time: {
			...missionTimeSchema,
			title: "Objective arrival time",
		},
	},
};

/**
 * UI schema for {@link missionAdvancedSchema}.
 *
 * Controls must target **leaf scalar** scopes — `shadcnRenderer` has no
 * object-control renderer, so a `Control` on an object scope (e.g.
 * `#/properties/arrival_time`) renders "No applicable renderer found". Every Control
 * below therefore points at a concrete scalar, grouped for readability.
 */
const control = (scope: string) => ({ type: "Control", scope });

export const missionAdvancedUiSchema: UISchemaElement = {
	type: "VerticalLayout",
	elements: [
		{
			type: "Group",
			label: "Arrival time",
			elements: [
				control("#/properties/arrival_time/properties/earliest"),
				control("#/properties/arrival_time/properties/target"),
				control("#/properties/arrival_time/properties/latest"),
			],
		},
	],
} as unknown as UISchemaElement;

/** The slice of a mission draft fed to the advanced JSON-Forms editor. */
export interface MissionAdvancedData {
	arrival_time?: unknown;
}
