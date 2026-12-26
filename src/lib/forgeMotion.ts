import { type Bone, type Object3D } from 'three';
import { bindNamedPose, mapPose, parseNamedPose, type NamedPose } from './skowtNamedPose';

export const motionTextLimit = 1024 * 1024;

export function parseNamedMotion(text: string): NamedPose[] | null {
  if (text.length > motionTextLimit || new TextEncoder().encode(text).length > motionTextLimit) return null;
  try {
    // Raw newlines cannot occur inside JSON strings. Allow separate pretty-
    // printed copies on successive lines as well as a conventional JSON array.
    const array = text.trimStart().startsWith('[');
    const values: unknown = JSON.parse(array ? text : '[' + text.replace(/}[ \t\r]*\n\s*{/g, '},{') + ']');
    if (!Array.isArray(values) || !values.length || values.length > 256) return null;
    if (!array && values.length === 1) {
      const pose = parseNamedPose(text);
      return pose && [pose];
    }
    const frames: NamedPose[] = [];
    let keys: string[] = [];
    for (const value of values) {
      const frame = parseNamedPose(JSON.stringify(value));
      if (!frame) return null;
      if (values.length > 1) {
        if (!frame.character?.trim() || !frame.move?.name.trim()) return null;
        if (!frames.length) keys = Object.keys(frame.joints);
        else if (frame.character !== frames[0].character || frame.move.name !== frames[0].move!.name ||
          frame.move.time <= frames.at(-1)!.move!.time || Object.keys(frame.joints).length !== keys.length ||
          !keys.every(key => Object.hasOwn(frame.joints, key))) return null;
      }
      frames.push(frame);
    }
    return frames;
  } catch { return null; }
}

export function bindNamedMotion(root: Object3D, bones: Bone[], frames: NamedPose[]) {
  const binding = bindNamedPose(root, mapPose(frames[0], bones));
  return {
    restore: binding.restore,
    seek(time: number) {
      if (frames.length === 1) return binding.sample(frames[0]);
      const right = frames.findIndex(frame => frame.move!.time >= time);
      if (right < 1) return binding.sample(right === 0 ? frames[0] : frames.at(-1)!);
      const a = frames[right - 1], b = frames[right];
      binding.sample(a, b, (time - a.move!.time) / (b.move!.time - a.move!.time));
    },
  };
}
