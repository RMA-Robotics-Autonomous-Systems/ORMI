---
paths:
    - "plugins/**"
    - "packages/ormi-core/src/widgets/**"
    - "packages/ormi-core/src/renderers/**"
    - "packages/ormi-core/src/datasources/**"
    - "packages/ormi-core/src/dashboard/components/topic-list/**"
    - "packages/ormi-core/src/dashboard/components/topic-route-button.tsx"
    - "packages/ormi-core/src/dashboard/state/use-topic-router.ts"
    - "packages/ormi-core/src/dashboard/state/use-available-topics.ts"
    - "apps/web/__tests__/topic-routing*"
---

# Topic routing, claims and pickers

- A `TopicSelect` the widget publishes to declares `direction: "publish"` in its `options`; a supporting input that only matters after the primary topic is bound declares `role: "secondary"`. `dataRequirements` cannot tell a publisher from a subscriber, so without the marker a sensor topic click offers to command a robot.
- Routing is claimed, never inferred: the owning plugin states which widget a topic opens as a `TopicClaim` on `PluginsHooks.TOPIC_ROUTING_CLAIMS` (`packages/ormi-core/src/widgets/topic-claims.ts`). `dataRequirements` answers compatibility, a claim answers routing. `apps/web/__tests__/topic-routing-mapping.test.tsx` fails when the mapping moves; agree the move before changing the expectation.
- Publish slots are offered, never automatic: a `/cmd_vel` click must still reach a control, but never open one by itself. A widget that can display a topic is never also its control.
- Never auto-bind a property match (an `Odometry` into a `number` slot via `pose.pose.position.x`): it plots a plausible wrong number. `canAutoBindSlot` is the single gate.
- Never add a buffer-size input to the operator UI. History depth is derived from the widget's own `buffersSize`; declare `options.buffer` on the `TopicSelect` if a widget needs more.
- Topic pickers settle once, not live, so rows do not move under the pointer. The poll lives in `useSettledTopics`; never add a second, and never give up (a fixed deadline latched "no topics" until a remount). An async list crossing the core boundary returns a `{ status: "waiting" } | { status: "settled", topics }` union, never a nullable array, so "still loading" never renders as "you have none".
- A `name` / `label` / `title` beside a `TopicSelect` derives from the bound topic and is never asked of the operator (`renderers/topic-selection/topic-derived-name.ts`, `seedArrayItem` in `widgets/topic-routing.ts`). It overwrites only a placeholder, and "was this derived?" is recomputed, never a stored flag.
- Widen a slot's `accepts` only to a wrapper holding exactly one field of the needed shape (`Pose` one `orientation`), never a container like `Movement` or `IMU`. A type no converter emits is inert; the Foxglove and rosbridge converters do not agree on which they emit.
- One topic list, `TopicsPanel`; never build a second. Previews come from the `PluginsHooks.TOPIC_PREVIEWS` filter and core never imports one.
