import { getViewerState, updateSelection } from "./viewer_store.js";
import { isKeyDown, isShiftDown } from "./keyboard.js";

// Roughly how long the camera takes to reach its target after an input delta,
// in seconds. Smaller values feel snappier, larger values feel weightier.
const SMOOTH_TIME_SECONDS = 0.06;

// Turns discrete drag/scroll deltas into smooth, frame-rate independent camera
// motion using a critically damped spring (the "SmoothDamp" method). Input
// deltas are accumulated into a target; each frame the applied value is sprung
// towards that target, so the camera responds immediately and settles without
// overshooting or depending on the frame rate.
function createSpringChannel() {
    const omega = 2 / SMOOTH_TIME_SECONDS;
    let target = 0;
    let value = 0;
    let velocity = 0;
    let applied = 0;

    return {
        // Accumulate raw input into the channel's target.
        add(delta) {
            target += delta;
        },
        // Advance the spring by dt seconds and report the motion to apply to
        // the camera this frame plus whether it is still settling.
        step(dt) {
            const x = omega * dt;
            // Stable approximation of exp(-x), valid for any non-negative x.
            const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
            const change = value - target;
            const temp = (velocity + omega * change) * dt;
            velocity = (velocity - omega * temp) * exp;
            value = target + (change + temp) * exp;

            const delta = value - applied;
            applied = value;

            const settled = Math.abs(value - target) < 1e-4 && Math.abs(velocity) < 1e-4;
            if (settled) {
                // Snap the asymptotic tail so the render loop can stop once the
                // remaining motion is below a pixel and invisible.
                value = target;
                velocity = 0;
            }

            return { delta, settled };
        }
    };
}

// One step of the same critically damped spring, returned as [value, velocity].
function smoothDamp(current, target, velocity, dt) {
    const omega = 2 / SMOOTH_TIME_SECONDS;
    const x = omega * dt;
    const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
    const change = current - target;
    const temp = (velocity + omega * change) * dt;
    return [target + (change + temp) * exp, (velocity - omega * temp) * exp];
}

const CAMERA_MODES = ["orbit", "arcball", "fly"];
const PROJECTIONS = ["perspective", "orthographic"];

// Yaw/pitch that place the camera on an axis looking at the scene centre. The
// ±Y views sit exactly on the poles; orbiting only clamps pitch further away
// from the horizon, so leaving a pole view does not pop.
const AXIS_VIEWS = {
    "+X": { yaw: Math.PI / 2, pitch: 0 },
    "-X": { yaw: -Math.PI / 2, pitch: 0 },
    "+Y": { yaw: 0, pitch: -Math.PI / 2 },
    "-Y": { yaw: 0, pitch: Math.PI / 2 },
    "+Z": { yaw: 0, pitch: 0 },
    "-Z": { yaw: Math.PI, pitch: 0 }
};
const MaxPitch = Math.PI / 2 - 0.01;
const DollyFactor = 0.05;
const MaxNearFarRatio = 10000;
// Keyboard speeds, in pixels (rotation/pan) or wheel notches (zoom) per second.
const ROTATE_SPEED = 180;
const ORBIT_PAN_SPEED = 400;
const FLY_MOVE_SPEED = 8;
const ZOOM_SPEED = 6.0;
// Multiplier applied to WASD/QE/+/- keyboard motion while Shift is held.
const SHIFT_SPEED_BOOST = 2.5;
// Widen the far plane in fly mode so flying away from the scene does not clip.
const FLY_FAR_PLANE_SCALE = 10;
// Fly-mode tuning: mouse-drag look is halved while keyboard look/move is
// doubled, so the two input methods feel comparable.
const FLY_MOUSE_LOOK_SENSITIVITY = 0.5;
const FLY_KEY_SPEED = 2.0;

// Map an angle onto the equivalent value closest to `reference`, so springing
// from `reference` to the result takes the shortest way around.
const nearestAngle = (angle, reference) => {
    let delta = angle - reference;
    delta -= 2 * Math.PI * Math.round(delta / (2 * Math.PI));
    return reference + delta;
};

const wrapAngle = (angle) => nearestAngle(angle, 0);

// Arcball rotation per unit of sphere angle. Doubling it (as Shoemake's
// arcball does) makes a drag across the view rotate about as far as orbiting.
const ARCBALL_SPEED = 2;

// Radii (in arcball coordinates) over which motion around the view centre
// blends from free tumbling into pure roll. Beyond the outer radius, including
// the canvas area outside the inscribed circle, circling the centre only rolls.
const ROLL_RING_INNER = 0.7;
const ROLL_RING_OUTER = 1.0;
// Roll per unit of cursor angle around the view centre.
const ROLL_RING_SPEED = 2;

const smoothstep = (edge0, edge1, x) => {
    const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
};

// Project a point in arcball coordinates (the view's inscribed circle has
// radius 1, y up) onto Bell's virtual trackball: a sphere in the middle that
// blends into a hyperbolic sheet outside, avoiding a seam at the rim.
const projectToSphere = ([x, y]) => {
    const d2 = x * x + y * y;
    const z = d2 <= 0.5 ? Math.sqrt(1 - d2) : 0.5 / Math.sqrt(d2);
    const length = Math.hypot(x, y, z);
    return [x / length, y / length, z / length];
};

// The view-space rotation vector (axis × angle) that carries the trackball
// from one pointer position to the next.
const trackballRotation = (from, to) => {
    const a = projectToSphere(from);
    const b = projectToSphere(to);
    const axis = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const sin = Math.hypot(axis[0], axis[1], axis[2]);
    if (sin < 1e-9) return [0, 0, 0];
    const angle = Math.atan2(sin, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) * ARCBALL_SPEED;
    return axis.map((v) => (v / sin) * angle);
};

// The view-space rotation vector for a pointer move. On the trackball alone,
// circling near the edge would roll and also tilt the view, so near the edge
// the motion around the view centre is split off as pure roll and only the rest
// goes through the trackball.
const arcballRotation = (from, to) => {
    const rFrom = Math.hypot(from[0], from[1]);
    const rTo = Math.hypot(to[0], to[1]);
    let roll = 0;
    if (rFrom > 1e-6 && rTo > 1e-6) {
        const weight = smoothstep(ROLL_RING_INNER, ROLL_RING_OUTER, (rFrom + rTo) / 2);
        const turn = wrapAngle(Math.atan2(to[1], to[0]) - Math.atan2(from[1], from[0]));
        roll = weight * turn;
    }
    // Undo the rolled part of the move before handing the rest to the trackball.
    const c = Math.cos(-roll);
    const s = Math.sin(-roll);
    const rest = [to[0] * c - to[1] * s, to[0] * s + to[1] * c];
    const rotation = trackballRotation(from, rest);
    rotation[2] += roll * ROLL_RING_SPEED;
    return rotation;
};

// Rotate `v` around the unit `axis` by `angle` (Rodrigues' formula).
const rotateAround = (v, axis, angle) => {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const d = (v[0] * axis[0] + v[1] * axis[1] + v[2] * axis[2]) * (1 - c);
    const cross = [
        axis[1] * v[2] - axis[2] * v[1],
        axis[2] * v[0] - axis[0] * v[2],
        axis[0] * v[1] - axis[1] * v[0]
    ];
    return [0, 1, 2].map((i) => v[i] * c + cross[i] * s + axis[i] * d);
};

/**
 * Owns the user camera's motion, mode and projection: smooths discrete input
 * deltas and applies them to the camera each frame, either orbiting around a
 * target (turntable or free arcball) or flying freely through the scene, with
 * a perspective or orthographic frustum. Kept out of `main.js` so the render
 * loop only has to call `tick()` and forward raw input deltas.
 *
 * @param {import("@khronosgroup/gltf-viewer").GltfState} state
 */
export function createCameraController(state) {
    const camera = state.userCamera;

    const orbitX = createSpringChannel();
    const orbitY = createSpringChannel();
    const panX = createSpringChannel();
    const panY = createSpringChannel();
    const strafeX = createSpringChannel();
    const strafeY = createSpringChannel();
    const zoom = createSpringChannel();
    // Arcball rotation vector in view space (x right, y up, z towards the viewer).
    const arcX = createSpringChannel();
    const arcY = createSpringChannel();
    const arcZ = createSpringChannel();
    const isEnabled = () => state.cameraNodeIndex === undefined;
    let lastTime = undefined;
    let mode = getViewerState().selection.cameraMode ?? "orbit";
    let projection = getViewerState().selection.cameraProjection ?? "perspective";
    let animation = null;
    // The camera pose is owned here: an explicit orbit point (`target`, kept in
    // double precision), the distance from it, and yaw/pitch/roll. Yaw, pitch
    // and distance stay on the camera (`rotAroundY` / `rotAroundX` /
    // `distance`) so the renderer's own helpers keep working; every change is
    // written to `camera.transform` via `writeCamera`, which is never read back
    // except after the renderer itself has reset or refitted the camera. Roll
    // only exists in arcball mode; orbit and fly keep it at 0.
    let target = Array.from(camera.getTarget());
    let roll = 0;
    // The followed node: `locate` returns its current world position, `last` the
    // position the camera was last moved for. Null when nothing is followed.
    let followed = null;
    // Changes what is followed, publishing the followed node for the UI.
    const setFollowed = (next) => {
        followed = next;
        const node = next?.node;
        if (getViewerState().selection.followedNode !== node) {
            updateSelection({ followedNode: node });
        }
    };

    const getAspectRatio = () => camera.perspective.aspectRatio ?? 1;
    const tanHalfYfov = () => Math.tan(camera.perspective.yfov / 2);

    const push = (channel, delta) => {
        if (!isEnabled()) return;
        channel.add(delta);
    };

    // The camera's world axes for the current angles: yaw (world Y), then pitch
    // (local X), then roll (local Z).
    const basis = () => {
        const yaw = camera.rotAroundY;
        const pitch = camera.rotAroundX;
        const cy = Math.cos(yaw);
        const sy = Math.sin(yaw);
        const cp = Math.cos(pitch);
        const sp = Math.sin(pitch);
        const cr = Math.cos(roll);
        const sr = Math.sin(roll);
        // Columns of Ry * Rx; roll then mixes the right and up axes.
        const x = [cy, 0, -sy];
        const y = [sy * sp, cp, cy * sp];
        return {
            right: [0, 1, 2].map((i) => x[i] * cr + y[i] * sr),
            up: [0, 1, 2].map((i) => y[i] * cr - x[i] * sr),
            forward: [-sy * cp, sp, -cy * cp]
        };
    };

    // The camera position implied by the orbit point, distance and angles.
    const position = (forward = basis().forward) =>
        target.map((t, i) => t - forward[i] * camera.distance);

    // Write the pose to the renderer's camera transform.
    const writeCamera = () => {
        const { right, up, forward } = basis();
        const eye = position(forward);
        const m = new Float32Array(16);
        for (let i = 0; i < 3; i++) {
            m[i] = right[i];
            m[4 + i] = up[i];
            m[8 + i] = -forward[i];
            m[12 + i] = eye[i];
        }
        m[15] = 1;
        camera.transform = m;
    };

    // Re-read the orbit point after the renderer has reset or refitted the
    // camera (`resetView`, `fitViewToScene`, ...).
    const readCamera = () => {
        target = Array.from(camera.getTarget());
    };

    // Turntable rotation for orbit (around the orbit point) and fly (in place).
    // Roll only exists in arcball mode, so here the horizon is level: a
    // horizontal drag turns around the world's vertical axis and a vertical drag
    // tilts around the camera's right axis. Pitch is clamped short of the poles,
    // but a camera already beyond that limit (e.g. the ±Y axis views) is not
    // pulled back.
    const turntableRotate = (dPhi, dTheta, fly) => {
        const eye = position();
        const limit = Math.max(MaxPitch, Math.abs(camera.rotAroundX));
        camera.rotAroundY += -dPhi * camera.orbitSpeed;
        camera.rotAroundX += -dTheta * camera.orbitSpeed;
        camera.rotAroundX = Math.max(-limit, Math.min(limit, camera.rotAroundX));
        if (fly) {
            const { forward } = basis();
            target = eye.map((e, i) => e + forward[i] * camera.distance);
        }
        writeCamera();
    };

    // Rotate freely around the orbit point by a view-space rotation vector that
    // turns the scene (x right, y up, z towards the viewer). The camera turns
    // the opposite way; the result is folded back into yaw/pitch/roll so every
    // mode keeps sharing one pose.
    const arcballRotate = (rotation) => {
        const angle = Math.hypot(rotation[0], rotation[1], rotation[2]);
        if (angle === 0) return;
        const { right, up, forward } = basis();
        const axis = [0, 1, 2].map(
            (i) => (rotation[0] * right[i] + rotation[1] * up[i] - rotation[2] * forward[i]) / angle
        );
        setAnglesFromAxes(
            rotateAround(right, axis, -angle),
            rotateAround(up, axis, -angle),
            rotateAround(forward, axis, -angle)
        );
        writeCamera();
    };

    // Move the camera and its orbit point together along the screen's right/up
    // axes. The signs match the renderer's `camera.pan`: positive x moves left,
    // positive y moves down.
    const translate = (dX, dY, speed) => {
        const { right, up } = basis();
        target = target.map((t, i) => t - (dX * right[i] + dY * up[i]) * speed);
        writeCamera();
    };

    // Pan in perspective, matching the renderer's `camera.pan` speed.
    const pan = (dX, dY) => {
        translate(dX, dY, camera.panSpeed * (camera.distance / camera.baseDistance));
    };

    // Pan in orthographic mode, scaling the translation by the current zoom so
    // the scene stays under the cursor regardless of magnification.
    const orthoPan = (dX, dY) => {
        const ratio = camera.orthographic.ymag / (camera.baseDistance * tanHalfYfov());
        translate(dX, dY, camera.panSpeed * ratio);
    };

    // Strafe the fly camera, scaled by distance like `dolly` so lateral
    // movement matches forward/back speed.
    const flyStrafe = (dX, dY) => {
        translate(dX, dY, camera.distance * DollyFactor);
    };

    // Move the fly camera along its look direction. A positive delta moves
    // backwards, matching the orbit camera's zoom-out direction.
    const dolly = (delta) => {
        const { forward } = basis();
        const step = delta * camera.distance * DollyFactor;
        target = target.map((t, i) => t - forward[i] * step);
        writeCamera();
    };

    // Zoom exponentially towards the orbit point, matching the renderer's
    // `camera.zoomBy`.
    const zoomBy = (delta) => {
        let zoomLevel = Math.pow(camera.distance / camera.baseDistance, 1 / camera.zoomExponent);
        zoomLevel += camera.zoomFactor * delta;
        zoomLevel = Math.max(zoomLevel, 0.0001);
        camera.distance = Math.pow(zoomLevel, camera.zoomExponent) * camera.baseDistance;
        writeCamera();
        camera.fitCameraPlanesToExtents(camera.sceneExtents.min, camera.sceneExtents.max);
    };

    // Decompose unit camera axes into yaw/pitch/roll (the inverse of `basis`).
    // Any orientation, including upside-down ones from the arcball, has such a
    // decomposition with pitch in [-π/2, π/2].
    const setAnglesFromAxes = (right, up, forward) => {
        const [fx, fy, fz] = forward;
        const pitch = Math.asin(Math.max(-1, Math.min(1, fy)));
        let yaw;
        if (Math.hypot(fx, fz) > 1e-6) {
            yaw = Math.atan2(-fx, -fz);
        } else {
            // Looking straight up or down: the look direction carries no yaw, so
            // take it from the up axis and treat the camera as unrolled.
            yaw = fy < 0 ? Math.atan2(-up[0], -up[2]) : Math.atan2(up[0], up[2]);
        }
        camera.rotAroundY = yaw;
        camera.rotAroundX = pitch;

        // Roll is the angle of the right axis within the unrolled right/up plane.
        const cy = Math.cos(yaw);
        const sy = Math.sin(yaw);
        const cp = Math.cos(pitch);
        const sp = Math.sin(pitch);
        const cr = right[0] * cy - right[2] * sy;
        const sr = right[0] * sy * sp + right[1] * cp + right[2] * cy * sp;
        roll = Math.atan2(sr, cr);
    };

    // Decompose the camera transform, e.g. after importing a camera matrix.
    const syncAnglesFromCamera = () => {
        const t = camera.transform;
        const unit = (v) => {
            const length = Math.hypot(v[0], v[1], v[2]) || 1;
            return v.map((x) => x / length);
        };
        setAnglesFromAxes(
            unit([t[0], t[1], t[2]]),
            unit([t[4], t[5], t[6]]),
            camera.getLookDirection()
        );
    };

    // Zoom the orthographic frustum by scaling xmag/ymag, mirroring `zoomBy`'s
    // exponential behaviour so the same zoom level is preserved when toggling.
    const orthoZoomBy = (delta) => {
        const baseYmag = camera.baseDistance * tanHalfYfov();
        let zoomLevel = Math.pow(camera.orthographic.ymag / baseYmag, 1 / camera.zoomExponent);
        zoomLevel += camera.zoomFactor * delta;
        zoomLevel = Math.max(zoomLevel, 0.0001);
        camera.orthographic.ymag = Math.pow(zoomLevel, camera.zoomExponent) * baseYmag;
        camera.orthographic.xmag = camera.orthographic.ymag * getAspectRatio();
    };

    // Fit the orthographic near/far planes around the scene, mirroring
    // `fitCameraPlanesToExtents` which only writes to the perspective planes.
    const applyOrthoPlanes = () => {
        const min = camera.sceneExtents.min;
        const max = camera.sceneExtents.max;
        const longest = 10 * Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
        let zNear = camera.distance - longest * 0.6;
        let zFar = camera.distance + longest * 0.6;
        zNear = Math.max(zNear, zFar / MaxNearFarRatio);
        if (!Number.isFinite(zNear) || zNear <= 0) zNear = 0.001;
        if (!Number.isFinite(zFar) || zFar <= zNear) zFar = zNear + 1;
        camera.orthographic.znear = zNear;
        camera.orthographic.zfar = zFar;
    };

    // Derive the orthographic frustum from the current distance so both
    // projections frame the same content.
    const syncOrthoFromDistance = () => {
        camera.orthographic.ymag = camera.distance * tanHalfYfov();
        camera.orthographic.xmag = camera.orthographic.ymag * getAspectRatio();
    };

    // Recompute the near/far planes for a projection, widening the far plane in
    // fly mode so flying away from the scene does not clip it.
    const syncFarPlane = (type) => {
        if (type === "orthographic") {
            applyOrthoPlanes();
            if (mode === "fly") camera.orthographic.zfar *= FLY_FAR_PLANE_SCALE;
        } else {
            camera.fitCameraPlanesToExtents(camera.sceneExtents.min, camera.sceneExtents.max);
            if (mode === "fly") camera.perspective.zfar *= FLY_FAR_PLANE_SCALE;
        }
    };

    // Scale or restore the far planes when entering/leaving fly mode.
    const scaleFarPlanes = (enabled) => {
        const factor = enabled ? FLY_FAR_PLANE_SCALE : 1 / FLY_FAR_PLANE_SCALE;
        camera.perspective.zfar *= factor;
        camera.orthographic.zfar *= factor;
    };

    const sceneCenter = () => {
        const min = camera.sceneExtents.min;
        const max = camera.sceneExtents.max;
        return [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
    };

    // The distance that frames the scene extents, matching resetView's framing
    // without mutating the camera.
    const fittedDistance = () => {
        const min = camera.sceneExtents.min;
        const max = camera.sceneExtents.max;
        const maxAxisLength = Math.max(max[0] - min[0], max[1] - min[1]);
        const yfov = camera.perspective.yfov;
        const xfov = camera.perspective.yfov * (camera.perspective.aspectRatio ?? 1);
        const yZoom = maxAxisLength / 2 / Math.tan(yfov / 2);
        const xZoom = maxAxisLength / 2 / Math.tan(xfov / 2);
        const distance = Math.max(xZoom, yZoom);
        return Number.isFinite(distance) && distance > 0 ? distance : 1;
    };

    // Move the camera along with the followed node, keeping its orientation,
    // distance and any pan offset. A running animation (e.g. the focus itself)
    // has its target springs moved too, so it lands on the node where it is now.
    const trackFollowed = () => {
        if (!followed || !isEnabled()) return;
        const now = followed.locate();
        if (!now) return;
        const delta = [0, 1, 2].map((i) => now[i] - followed.last[i]);
        if (delta.every((d) => d === 0)) return;
        followed.last = now;
        animation?.springs.target.forEach((s, i) => {
            s.value += delta[i];
            s.goal += delta[i];
        });
        target = target.map((t, i) => t + delta[i]);
        writeCamera();
    };

    // Start a one-shot animation that springs the camera's orbit pose toward a
    // goal using the same critically damped spring as the input channels. The
    // target and distance always spring; yaw/pitch/roll only when `orient` is set.
    // Omitted goal values keep their current value.
    const spring = (value, to) => ({ value, goal: to ?? value, velocity: 0 });
    const startAnimation = (goal) => {
        const goalTarget = goal.target ?? target;
        const springs = {
            target: [0, 1, 2].map((i) => spring(target[i], goalTarget[i])),
            distance: spring(camera.distance || 1, goal.distance)
        };
        if (goal.orient) {
            // Angles take the shortest way around so the camera does not spin the
            // long way when crossing the ±π seam.
            springs.yaw = spring(
                camera.rotAroundY,
                nearestAngle(goal.yaw ?? camera.rotAroundY, camera.rotAroundY)
            );
            springs.pitch = spring(camera.rotAroundX, goal.pitch);
            springs.roll = spring(roll, nearestAngle(goal.roll ?? roll, roll));
        }
        animation = { springs, refit: goal.distance !== undefined };
    };

    const stepAnimation = (dt) => {
        if (!animation) return false;

        const { springs } = animation;
        const all = [...springs.target, springs.distance];
        if (springs.yaw) all.push(springs.yaw, springs.pitch, springs.roll);

        let settled = true;
        for (const s of all) {
            [s.value, s.velocity] = smoothDamp(s.value, s.goal, s.velocity, dt);
            if (Math.abs(s.value - s.goal) >= 1e-4 || Math.abs(s.velocity) >= 1e-4) {
                settled = false;
            }
        }
        if (settled) {
            for (const s of all) s.value = s.goal;
        }

        if (springs.yaw) {
            camera.rotAroundY = springs.yaw.value;
            camera.rotAroundX = springs.pitch.value;
            roll = springs.roll.value;
        }
        camera.distance = springs.distance.value;
        target = springs.target.map((s) => s.value);
        writeCamera();
        if (animation.refit && projection === "orthographic") {
            syncOrthoFromDistance();
        }

        if (!settled) return true;

        if (springs.yaw) {
            camera.rotAroundY = wrapAngle(camera.rotAroundY);
            roll = wrapAngle(roll);
        }
        if (animation.refit) {
            camera.baseDistance = camera.distance;
            syncOrthoFromDistance();
            syncFarPlane(projection);
        }
        animation = null;
        return false;
    };

    // Spring the roll back to level, keeping the look direction. Folds into a
    // running animation so its other goals (look-at, focus, ...) still land.
    const levelRoll = () => {
        if (animation) {
            if (!animation.springs.yaw) {
                animation.springs.yaw = spring(camera.rotAroundY);
                animation.springs.pitch = spring(camera.rotAroundX);
                animation.springs.roll = spring(roll);
            }
            const rollSpring = animation.springs.roll;
            rollSpring.goal = nearestAngle(0, rollSpring.value);
        } else if (Math.abs(wrapAngle(roll)) > 1e-6) {
            startAnimation({ orient: true, roll: 0 });
        } else {
            roll = 0;
        }
    };

    // Rotate the camera to look along an axis direction, keeping the current
    // orbit target and zoom distance fixed so the focus never translates.
    const lookAtAxis = (axis) => {
        if (!isEnabled()) return;
        const view = AXIS_VIEWS[axis];
        if (!view) return;
        // Axis views are always level, so any arcball roll is undone too.
        startAnimation({ orient: true, yaw: view.yaw, pitch: view.pitch, roll: 0 });
    };

    // Adopt the renderer's orbit point and reapply the roll and the active
    // projection (type and near/far planes) after the renderer has reset or
    // fitted the camera, which cancels any running animation.
    const syncProjectionState = () => {
        // The camera was refitted, typically to a new scene, so stop following.
        setFollowed(null);
        // Land a cancelled roll animation on its goal, e.g. level after leaving arcball.
        if (animation?.springs.roll) roll = wrapAngle(animation.springs.roll.goal);
        animation = null;
        readCamera();
        writeCamera();
        syncOrthoFromDistance();
        camera.type = projection === "orthographic" ? "orthographic" : "perspective";
        syncFarPlane(projection);
    };

    // Feed held keys into the spring channels each frame, scaled by dt so
    // keyboard motion is continuous and frame-rate independent.
    const feedKeyboard = (dt) => {
        const boost = isShiftDown() ? SHIFT_SPEED_BOOST : 1;
        const rotateStep = ROTATE_SPEED * dt;
        const orbitPanStep = ORBIT_PAN_SPEED * dt;
        const flyStep = FLY_MOVE_SPEED * dt * boost;
        const zoomStep = ZOOM_SPEED * dt * boost;
        const rotateBoosted = rotateStep * boost;

        if (mode === "fly") {
            // WASD/QE move, arrows look around. Keyboard input is doubled so it
            // keeps pace with the (halved) mouse-drag look sensitivity.
            const flyLookStep = rotateStep * FLY_KEY_SPEED;
            const flyMoveStep = flyStep * FLY_KEY_SPEED;
            if (isKeyDown("KeyW")) push(zoom, -flyMoveStep);
            if (isKeyDown("KeyS")) push(zoom, flyMoveStep);
            if (isKeyDown("KeyA")) push(strafeX, flyMoveStep);
            if (isKeyDown("KeyD")) push(strafeX, -flyMoveStep);
            if (isKeyDown("KeyQ")) push(strafeY, flyMoveStep);
            if (isKeyDown("KeyE")) push(strafeY, -flyMoveStep);
            if (isKeyDown("ArrowUp")) push(orbitY, -flyLookStep);
            if (isKeyDown("ArrowDown")) push(orbitY, flyLookStep);
            if (isKeyDown("ArrowLeft")) push(orbitX, -flyLookStep);
            if (isKeyDown("ArrowRight")) push(orbitX, flyLookStep);
        } else {
            // Orbit: WASD rotates, arrows pan.
            if (isKeyDown("KeyW")) push(orbitY, rotateBoosted);
            if (isKeyDown("KeyS")) push(orbitY, -rotateBoosted);
            if (isKeyDown("KeyA")) push(orbitX, rotateBoosted);
            if (isKeyDown("KeyD")) push(orbitX, -rotateBoosted);
            if (isKeyDown("ArrowUp")) push(panY, -orbitPanStep);
            if (isKeyDown("ArrowDown")) push(panY, orbitPanStep);
            if (isKeyDown("ArrowLeft")) push(panX, orbitPanStep);
            if (isKeyDown("ArrowRight")) push(panX, -orbitPanStep);
            if (mode === "arcball") {
                // Q/E twist the scene counter-clockwise / clockwise on screen.
                const twist = rotateBoosted * camera.orbitSpeed;
                if (isKeyDown("KeyQ")) push(arcZ, twist);
                if (isKeyDown("KeyE")) push(arcZ, -twist);
            }
        }

        const zoomAmount = mode === "fly" ? flyStep * FLY_KEY_SPEED : zoomStep;
        if (isKeyDown("Equal") || isKeyDown("NumpadAdd")) push(zoom, -zoomAmount);
        if (isKeyDown("Minus") || isKeyDown("NumpadSubtract")) push(zoom, zoomAmount);
    };

    return {
        // `arcball` optionally carries the pointer's previous and current
        // positions (`from` / `to`) in arcball coordinates: the view's inscribed
        // circle has radius 1, y up. Without it (e.g. keyboard), arcball mode
        // rotates as if dragging through the centre.
        pushOrbit: (dPhi, dTheta, arcball) => {
            if (mode === "arcball" && arcball) {
                const [x, y, z] = arcballRotation(arcball.from, arcball.to);
                push(arcX, x);
                push(arcY, y);
                push(arcZ, z);
                return;
            }
            const sensitivity = mode === "fly" ? FLY_MOUSE_LOOK_SENSITIVITY : 1;
            push(orbitX, dPhi * sensitivity);
            push(orbitY, dTheta * sensitivity);
        },
        pushPan: (dX, dY) => {
            push(panX, dX);
            push(panY, dY);
        },
        pushZoom: (dZoom) => push(zoom, dZoom),
        setMode: (next) => {
            if (!CAMERA_MODES.includes(next) || next === mode) return;
            if (mode === "fly") scaleFarPlanes(false);
            if (next === "fly") scaleFarPlanes(true);
            mode = next;
            // Roll only exists in arcball mode; level it out when leaving.
            if (mode !== "arcball") levelRoll();
        },
        lookAt: lookAtAxis,
        // Move the camera so the given world position becomes the orbit/look
        // target, keeping the current orientation and distance.
        focusOn: (position) => {
            if (!isEnabled() || !position) return;
            startAnimation({ orient: false, target: position });
        },
        // Keep moving the camera with a node. `locate` returns the node's world
        // position each frame, or undefined while it has none.
        follow: (node, locate) => {
            const now = locate();
            setFollowed(now ? { node, locate, last: now } : null);
        },
        // Move the camera with the followed node. Called once the frame's node
        // transforms are final and before drawing, so the camera doesn't trail.
        trackFollowed,
        // The user camera's pose: orbit point, distance and angles.
        getPose: () => ({
            target: [...target],
            distance: camera.distance,
            yaw: camera.rotAroundY,
            pitch: camera.rotAroundX,
            roll
        }),
        // Jump to a pose from getPose, e.g. one saved before a reload.
        setPose: (pose) => {
            if (!isEnabled()) return;
            animation = null;
            setFollowed(null);
            target = [...pose.target];
            camera.distance = pose.distance;
            camera.rotAroundY = pose.yaw;
            camera.rotAroundX = pose.pitch;
            roll = mode === "arcball" ? pose.roll : 0;
            writeCamera();
            syncOrthoFromDistance();
            syncFarPlane(projection);
        },
        setProjection: (type) => {
            if (!PROJECTIONS.includes(type) || type === projection) return;
            if (type === "orthographic") {
                syncOrthoFromDistance();
                camera.type = "orthographic";
                syncFarPlane("orthographic");
            } else {
                // Convert scale back to distance so the framed content is kept.
                camera.distance = camera.orthographic.ymag / tanHalfYfov();
                writeCamera();
                camera.type = "perspective";
                syncFarPlane("perspective");
            }
            projection = type;
        },
        // Called after the camera has been fitted to a scene so the orthographic
        // frustum and active projection match the new distance.
        syncProjection: syncProjectionState,
        // Adjust the user camera's vertical field of view (given in degrees).
        setFov: (degrees) => {
            camera.setVerticalFoV((degrees * Math.PI) / 180);
            if (projection === "orthographic") {
                syncOrthoFromDistance();
            }
        },
        // Reapply the enforced-aspect-ratio selection to the user camera.
        syncAspectRatio: () => {
            const { enforceAspectRatio, cameraAspectRatio } = getViewerState().selection;
            camera.enforceAspectRatio = enforceAspectRatio;
            if (enforceAspectRatio) {
                camera.perspective.aspectRatio = cameraAspectRatio;
            }
        },
        // Apply an exported camera description (the output of cameraExport) to the
        // user camera: its world transform and projection parameters. A glTF
        // camera has no orbit point, so it is placed the current zoom distance
        // ahead of the imported camera.
        importCamera: ({ camera: cam, matrix }) => {
            if (!isEnabled() || !cam || !Array.isArray(matrix) || matrix.length !== 16) return;

            // Decompose the world transform into yaw/pitch/roll and an orbit point,
            // then rewrite it from those so continued orbiting stays coherent.
            animation = null;
            setFollowed(null);
            camera.transform = new Float32Array(matrix);
            syncAnglesFromCamera();
            // Only arcball mode keeps roll; elsewhere the horizon is levelled,
            // keeping the imported look direction.
            if (mode !== "arcball") roll = 0;
            const eye = matrix.slice(12, 15);
            const { forward } = basis();
            target = eye.map((e, i) => e + forward[i] * camera.distance);
            writeCamera();

            if (cam.type === "orthographic" && cam.orthographic) {
                camera.type = "orthographic";
                camera.orthographic.xmag = cam.orthographic.xmag ?? camera.orthographic.xmag;
                camera.orthographic.ymag = cam.orthographic.ymag ?? camera.orthographic.ymag;
                camera.orthographic.znear = cam.orthographic.znear ?? camera.orthographic.znear;
                camera.orthographic.zfar = cam.orthographic.zfar ?? camera.orthographic.zfar;
                projection = "orthographic";
                updateSelection({ cameraProjection: "orthographic" });
            } else if (cam.perspective) {
                const hasAspect = cam.perspective.aspectRatio !== undefined;
                camera.type = "perspective";
                camera.perspective.yfov = cam.perspective.yfov ?? camera.perspective.yfov;
                if (cam.perspective.znear !== undefined)
                    camera.perspective.znear = cam.perspective.znear;
                if (cam.perspective.zfar !== undefined)
                    camera.perspective.zfar = cam.perspective.zfar;
                if (hasAspect) {
                    camera.perspective.aspectRatio = cam.perspective.aspectRatio;
                    camera.enforceAspectRatio = true;
                } else {
                    camera.enforceAspectRatio = false;
                }
                projection = "perspective";
                updateSelection({
                    cameraProjection: "perspective",
                    cameraFov: (cam.perspective.yfov * 180) / Math.PI,
                    ...(hasAspect
                        ? {
                              cameraAspectRatio: cam.perspective.aspectRatio,
                              enforceAspectRatio: true
                          }
                        : { enforceAspectRatio: false })
                });
            }
        },
        // Refit the camera to the current scene and restore the default view.
        reset: () => {
            if (!isEnabled()) return;
            setFollowed(null);
            startAnimation({
                orient: true,
                yaw: 0,
                pitch: 0,
                roll: 0,
                target: sceneCenter(),
                distance: fittedDistance()
            });
        },
        tick: () => {
            const now = performance.now();
            const dt = lastTime === undefined ? 0 : (now - lastTime) / 1000;
            lastTime = now;

            feedKeyboard(dt);

            // A camera animation (focus / look-at) drives the camera and
            // suspends incremental input until it settles.
            if (stepAnimation(dt)) {
                return true;
            }

            const oX = orbitX.step(dt);
            const oY = orbitY.step(dt);
            const pX = panX.step(dt);
            const pY = panY.step(dt);
            const sX = strafeX.step(dt);
            const sY = strafeY.step(dt);
            const z = zoom.step(dt);
            const aX = arcX.step(dt);
            const aY = arcY.step(dt);
            const aZ = arcZ.step(dt);

            const fly = mode === "fly";
            const ortho = projection === "orthographic";

            if (mode === "arcball") {
                // Pointer drags arrive as arcball rotations; keyboard (and any
                // other) orbit input rotates as if dragging through the centre,
                // where a drag right/down turns the scene about view +y/+x.
                const speed = camera.orbitSpeed;
                arcballRotate([aX.delta + oY.delta * speed, aY.delta + oX.delta * speed, aZ.delta]);
            } else if (oX.delta !== 0 || oY.delta !== 0) {
                turntableRotate(oX.delta, oY.delta, fly);
            }
            if (fly && (sX.delta !== 0 || sY.delta !== 0)) {
                // Keyboard fly strafe, scaled by distance to match dolly.
                flyStrafe(sX.delta, sY.delta);
            }
            if (pX.delta !== 0 || pY.delta !== 0) {
                // Mouse pan (all modes) and arrow-key pan in orbit.
                if (!fly && ortho) orthoPan(pX.delta, pY.delta);
                else pan(pX.delta, pY.delta);
            }
            if (z.delta !== 0) {
                if (ortho) orthoZoomBy(z.delta);
                else if (fly) dolly(z.delta);
                else zoomBy(z.delta);
            }

            return [oX, oY, pX, pY, sX, sY, z, aX, aY, aZ].some((s) => s.delta !== 0 || !s.settled);
        }
    };
}
