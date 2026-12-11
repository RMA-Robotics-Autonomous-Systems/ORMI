import { DatasourceProviderSettings } from "@workspace/ormi-core/datasources";

/**
 * C2 type definitions and lifecycle enums.
 *
 * Ground truth: the RMA Multi-Agent Framework C2 source
 * (`c2_msgs/json/Enums.hpp`, `MissionConfig.hpp`, `MissionFeedback.hpp`).
 */

// ============================================================================
// Lifecycle enums (confirmed against c2_msgs/json/Enums.hpp)
// ============================================================================

/** Operator-issued command (the `requested_state` sent to :5001/change_status). */
export enum MissionStatusRequest {
	INIT = 0,
	APPROVE = 1,
	START = 2,
	PAUSE = 3,
	STOP = 4,
	DELETE = 5,
}

/** Mission state reported in the `mission_feedback` JSON `status` field. */
export enum MissionStatus {
	NONE = 0,
	PLANNED = 1,
	PLANNED_ALTERNATIVE = 2,
	PLANNED_FAILED = 3,
	ACCEPTED = 4,
	STARTED = 5,
	PAUSED = 6,
	FAILED = 7,
	STOPPED = 8,
	DELETED = 9,
	COMPLETED = 10,
}

/** Mission-level intent. */
export enum MissionBehavior {
	NAVIGATE = 0,
	COVERAGE = 1,
	NAVIGATE_NO_PLANNING = 2,
}

// ============================================================================
// Mission definition (the payload submitted to :5001 initialize)
// ============================================================================

/**
 * A point/window in time. When present in a config, all three fields are
 * required ISO-8601 date-time strings (the validator enforces this; C2 crashes
 * on a partial block).
 */
export interface MissionTime {
	earliest?: string;
	latest?: string;
	target?: string;
}

/** A GeoJSON-like geometry, or a reference to a stored MapDB feature. */
export interface MissionGeometry {
	geometry?: {
		coordinates: unknown;
		geometry_type?: string;
	};
	/** Reference an existing MapDB feature instead of inline geometry. */
	feature_id?: string;
}

/** Mission objective (C2 `MissionObjective`). */
export interface MissionObjective {
	geometries: MissionGeometry[];
	arrival_time?: MissionTime;
	minimum_distance?: number;
	maximum_distance?: number;
	/** At least [yaw, pitch, roll]. */
	vehicle_orientation?: number[];
	/**
	 * ⚠ C2 mishandles this field (known upstream bug); the validator warns when
	 * it is used at all.
	 */
	vehicle_orientation_origin?: unknown;
	vehicle_order?: boolean;
	line_of_sight?: MissionGeometry;
	line_of_sight_propagation?: boolean;
	maximize_coverage?: boolean;
	maximize_coverage_distances?: number[];
}

/** Mission configuration object (serialized to a JSON string when submitted). */
export interface MissionConfig {
	/** Optional; if present must be a string (C2 crashes on a non-string). */
	mission_id?: string;
	/** Display name (ORMI-side; not part of the C2 planner contract). */
	name?: string;
	behavior: MissionBehavior;
	objective: MissionObjective;
	/** Agent ids allocated to the mission (non-empty list of strings). */
	vehicles: string[];
}

/**
 * Keys an older build stored on a mission and nothing reads any more.
 *
 * The C2 initializes a mission from `{ mission_id, graph_ref, vehicles }`
 * alone; speed is capped by each robot's own `vehicle.max_speed` and behaviour
 * comes from the graph. The fog, planner and edge code read none of the
 * transit/start vehicle constraints, formation or optimisation fields, and the
 * database server only stores them. {@link withoutRetiredMissionFields} drops
 * them, so the next save of a mission written before their removal stops
 * carrying them.
 */
export const RETIRED_MISSION_KEYS = ["start", "transit"] as const;

/** Objective keys an older build stored and nothing reads any more. */
export const RETIRED_OBJECTIVE_KEYS = [
	"vehicle_formation",
	"vehicle_formation_distance",
] as const;

/**
 * A copy of a stored mission object without the {@link RETIRED_MISSION_KEYS}
 * and {@link RETIRED_OBJECTIVE_KEYS}. Every other field, known or not, is kept
 * verbatim; the input is not mutated.
 *
 * @param mission - A stored mission or draft (any shape).
 * @returns The same mission without the retired keys.
 */
export function withoutRetiredMissionFields<T extends object>(mission: T): T {
	const next = { ...mission } as Record<string, unknown>;
	for (const key of RETIRED_MISSION_KEYS) delete next[key];
	const objective = next.objective;
	if (
		objective &&
		typeof objective === "object" &&
		!Array.isArray(objective)
	) {
		const kept = { ...(objective as Record<string, unknown>) };
		for (const key of RETIRED_OBJECTIVE_KEYS) delete kept[key];
		next.objective = kept;
	}
	return next as T;
}

// ============================================================================
// CRUD entities
// ============================================================================

/** A stored map feature (MapDB), GeoJSON Feature shape. */
export interface C2Feature {
	type?: "Feature";
	properties?: {
		feature_type?: string;
		name?: string;
		feature_id?: string;
		[k: string]: unknown;
	};
	geometry?: { type?: string; coordinates?: unknown };
	[k: string]: unknown;
}

/** A registered vehicle (VehicleDB). */
export interface C2Vehicle {
	agent_id: string;
	[k: string]: unknown;
}

// ============================================================================
// Datasource settings
// ============================================================================

/**
 * C2 Control datasource settings.
 *
 * `missionControlUrl` → the C++ REST service (commands, default :5001).
 * `dbUrl`             → the Mongo Express REST service (CRUD, default :5000).
 *
 * Live telemetry does NOT flow through this datasource — it rides ORMI's own
 * rosbridge/foxglove datasource pointed at the same ROS graph.
 */
export interface C2ControlSettings extends DatasourceProviderSettings {
	missionControlUrl: string;
	dbUrl: string;
	/**
	 * OPTIONAL bearer token for the C2 REST surfaces.
	 *
	 * The old backend is unauthenticated; the new one fails closed and requires
	 * a token. Leave it blank against an unauthenticated C2 (nothing is sent, so
	 * the old backend is unaffected). One token for both servers: it is sent on
	 * EVERY `:5001` (`missionControlUrl`) and EVERY `:5000` (`dbUrl`) request,
	 * reads included (MAF #168 closed `:5000`'s GETs; only `/health` is open).
	 * The name predates the second surface and is kept so stored settings
	 * still resolve.
	 *
	 * See `datasource/remote-calls.ts` → `applyC2Auth` / `requiresC2Auth` for
	 * the exact rule and headers.
	 */
	missionControlToken?: string;
}
