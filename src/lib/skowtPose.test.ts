import { expect, it } from 'vitest';
import { readSkowtPose } from './skowtPose';

const prefix = 'https://skowt.cc/a/hHC6oqoke#pose=';
const link = (bytes: Uint8Array) => prefix + btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// Synthetic packet: 3 header bytes, a four-byte clip name and time, six camera
// floats, three hips floats, then one joint, two face values and one chain.
function fixture() {
    const bytes = new Uint8Array(73);
    bytes.set([1, 31, 2, 4, ...new TextEncoder().encode('步1'), 0x39, 0x30]);
    const view = new DataView(bytes.buffer);
    [1, -2, 4.5, 0, 1.5, -3, 0, 0, 0].forEach((n, i) => view.setFloat32(10 + i * 4, n, true));
    bytes.set([1, 6, 0, 0, 0, 0, 0, 0, 255, 127], 46);
    bytes.set([2, 9, 255, 0, 250], 56);
    bytes.set([1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 255, 127], 61);
    return bytes;
}

it('reads eye and target in XYZ order, UTF-8 clip, seconds and counts without exposing rig data', () => {
    expect(readSkowtPose(link(fixture()))).toEqual({
        eye: [1, -2, 4.5], target: [0, 1.5, -3], clip: '步1', time: 123.45, joints: 1, faces: 2, chains: 1,
    });
    expect(readSkowtPose(prefix + 'AQAAAAAAAAAAAAAAAEBAAAAAAAAAAAAAAAAAAA')).toEqual({
        eye: [0, 0, 3], target: [0, 0, 0], clip: null, time: 0, joints: 0, faces: 0, chains: 0,
    });
});

it('rejects unrelated links, unsupported versions, invalid text and incomplete records', () => {
    const bytes = fixture();
    const valid = link(bytes);
    for (const bad of [valid.replace('skowt.cc', 'skowt.cc.example'), valid.replace('/a/', '/other/'),
        valid + '=', prefix + 'A'.repeat(65536), prefix + 'x', prefix, link(new Uint8Array([...bytes, 0]))]) {
        expect(readSkowtPose(bad)).toBeNull();
    }
    for (let n = 0; n < bytes.length; n++) expect(readSkowtPose(link(bytes.slice(0, n)))).toBeNull();
    for (const [at, value] of [[0, 2], [1, 63], [4, 255], [46, 4], [56, 99], [62, 17]]) {
        const bad = bytes.slice();
        bad[at] = value;
        expect(readSkowtPose(link(bad))).toBeNull();
    }
    expect(readSkowtPose(link(bytes.slice().fill(0, 10, 34)))).toBeNull();
    for (const at of [10, 22, 34]) {
        const bad = bytes.slice();
        new DataView(bad.buffer).setFloat32(at, Infinity, true);
        expect(readSkowtPose(link(bad))).toBeNull();
    }
});
