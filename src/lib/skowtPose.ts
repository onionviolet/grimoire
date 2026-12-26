type Point = [number, number, number];

export interface SkowtPose {
    eye: Point;
    target: Point;
    clip: string | null;
    time: number;
    joints: number;
    faces: number;
    chains: number;
}

export const maxSkowtLink = 64 * 1024;
const share = /^https:\/\/skowt\.cc\/a\/[A-Za-z0-9]{9}#pose=([A-Za-z0-9_-]+)$/;

// Keep a future share version bookmarkable even when we can't read it yet.
export function isSkowtPoseLink(url: string) {
    return url.length <= maxSkowtLink && share.test(url);
}

// Read only the framing and summary of a user-shared v1 pose. Bone, face and
// chain indices belong to the source rig and have no meaning on a local GLB.
export function readSkowtPose(url: string): SkowtPose | null {
    if (url.length > maxSkowtLink) return null;
    const payload = share.exec(url)?.[1];
    if (!payload) return null;
    try {
        const encoded = payload.replace(/-/g, '+').replace(/_/g, '/');
        const raw = atob(encoded);
        if (btoa(raw).replace(/=+$/, '') !== encoded) return null;
        const bytes = Uint8Array.from(raw, c => c.charCodeAt(0));
        const view = new DataView(bytes.buffer);
        const flags = bytes[1];
        if (bytes.length < 28 || bytes[0] !== 1 || (flags & ~31) !== 0) return null;
        let offset = 3; // Version, flags, background.
        let clip: string | null = null;
        let time = 0;
        if (flags & 1) {
            const length = bytes[offset++];
            if (!length) return null;
            clip = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(offset, offset + length));
            if (!clip || /\p{Cc}/u.test(clip)) return null;
            offset += length;
            time = view.getUint16(offset, true) / 100;
            offset += 2;
        }

        function point(): Point {
            const start = offset;
            offset += 12;
            return [view.getFloat32(start, true), view.getFloat32(start + 4, true), view.getFloat32(start + 8, true)];
        }
        const eye = point();
        const target = point();
        if (!eye.every(Number.isFinite) || !target.every(Number.isFinite)) return null;
        if (Math.hypot(eye[0] - target[0], eye[1] - target[1], eye[2] - target[2]) < 1e-6) return null;
        if ((flags & 2) && !point().every(Number.isFinite)) return null; // Hips.

        const joints = view.getUint8(offset);
        offset += 1 + joints * 9; // One index and four signed 16-bit components.
        const faces = flags & 8 ? view.getUint8(offset) : 0;
        if (flags & 8) offset += 1 + faces * 2;
        const chains = flags & 16 ? view.getUint16(offset, true) : 0;
        if (chains > 4096) return null;
        if (flags & 16) offset += 2 + chains * 10;
        if (offset !== bytes.length) return null;
        return { eye, target, clip, time, joints, faces, chains };
    } catch {
        // Bad Base64, invalid UTF-8 or a truncated field. The original link stays usable.
        return null;
    }
}
