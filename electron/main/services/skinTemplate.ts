import { app } from 'electron';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { promises as fs } from 'node:fs';
import { basename, join } from 'node:path';
import { z } from 'zod';
import { showOpenDialog, showSaveDialog } from './dialogs';
import { runVpkmerge, runVpkmergeStdout } from './modMerger';
import { exportModelAttachments } from './modelAttachments';
import { validateGlb } from './foundryModels';
import type { PoseRequest, PoseResult } from '../../../src/types/skinDoctor';
import type { ModelAttachment } from '../../../src/types/modelAttachment';

const gltf = z.object({
    nodes: z.array(z.object({ name: z.string().optional(), children: z.array(z.number()).optional(),
        mesh: z.number().optional(), skin: z.number().optional() }).passthrough()).max(10000),
    animations: z.array(z.object({ name: z.string().optional() }).passthrough()).optional(),
    skins: z.array(z.object({ joints: z.array(z.number()) }).passthrough()).optional(),
}).passthrough();

export function inspectGlb(bytes: Buffer) {
    if (bytes.toString('ascii', 0, 4) !== 'glTF' || bytes.readUInt32LE(4) !== 2 || bytes.readUInt32LE(8) !== bytes.length
        || bytes.toString('ascii', 16, 20) !== 'JSON' || bytes.readUInt32LE(12) > 16000000) throw new Error('glb');
    return gltf.parse(JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)), (key, value) => {
        if (key === 'uri' && (typeof value !== 'string' || !value.startsWith('data:'))) throw new Error('external');
        return value;
    }));
}

export function attachSockets(bytes: Buffer, sockets: ModelAttachment[]) {
    const doc = inspectGlb(bytes);
    let count = 0;
    const joints = new Set(doc.skins?.flatMap(skin => skin.joints));
    for (const socket of sockets) {
        const bone = doc.nodes.find((node, index) => joints.has(index) && node.name === socket.bone);
        if (!bone) continue;
        (bone.children ??= []).push(doc.nodes.length);
        doc.nodes.push({ name: 'socket_' + socket.name, translation: socket.position, rotation: socket.rotation });
        count++;
    }
    const json = Buffer.from(JSON.stringify(doc));
    const padded = Buffer.alloc(Math.ceil(json.length / 4) * 4, 32);
    json.copy(padded);
    const out = Buffer.concat([bytes.subarray(0, 20), padded, bytes.subarray(20 + bytes.readUInt32LE(12))]);
    out.writeUInt32LE(out.length, 8);
    out.writeUInt32LE(padded.length, 12);
    return { out, count };
}

export async function blenderPath() {
    if (process.platform !== 'win32') return process.platform === 'darwin' ? '/Applications/Blender.app/Contents/MacOS/Blender' : 'blender';
    const root = join(process.env.ProgramFiles ?? 'C:/Program Files', 'Blender Foundation');
    const folder = (await fs.readdir(root)).filter(name => /^Blender \d+\.\d+$/.test(name)).sort((a,b) => b.localeCompare(a, 'en', { numeric: true }))[0];
    if (!folder) throw new Error('blender');
    return join(root, folder, 'blender.exe');
}

export interface ForgeIO {
    input?: Buffer;
    weapon?: Buffer;
    passes?: number;
    nativeRig?: boolean;
    outfit?: import('../../../src/types/skinDoctor').MotionOutfit;
    save: (data: Buffer) => Promise<string>;
}
export async function buildHeroTemplate(source: { base: string; entry: string }, req: PoseRequest, dir: string, io?: ForgeIO,
    onPicked?: (fileName: string) => void): Promise<PoseResult> {
    const { base, entry } = source;
    const packing = req.action === 'modelExport' || req.action === 'modelInstall';
    const part = req.part ?? 'body';
    if (packing || req.action === 'fit') {
        let data = io?.input;
        if (!io) {
            const { canceled, filePaths } = await showOpenDialog({ properties: ['openFile'], filters: [{ name: 'GLB', extensions: ['glb'] }] });
            if (canceled || !filePaths[0]) return { state: 'cancelled' };
            if ((await fs.stat(filePaths[0])).size > 128 * 1024 * 1024) throw new Error('glb');
            data = await fs.readFile(filePaths[0]);
            onPicked?.(basename(filePaths[0]));
        }
        if (!data || data.length > 128 * 1024 * 1024) throw new Error('glb');
        inspectGlb(data);
        await fs.writeFile(join(dir, 'input.glb'), data);
        if (io?.weapon) {
            inspectGlb(io.weapon);
            await fs.writeFile(join(dir, 'weapon.glb'), io.weapon);
        }
    }
    const available = z.array(z.object({ name: z.string(), frameCount: z.number() })).parse(JSON.parse(
        await runVpkmergeStdout(['model', 'clips', '--vpk', base, '--entry', entry, '--json'])));
    const eligible = available.filter(a => a.frameCount > 1 && a.frameCount <= 240);
    const picks = [/_stand_idle$/i, /_run_n$/i, /_crouch_idle$/i].map(pattern => {
        const matching = eligible.filter(a => pattern.test(a.name));
        return (matching.find(a => /^(primary|weapon)_/i.test(a.name)) ?? matching[0])?.name;
    });
    const clips = [...new Set(picks.filter((n): n is string => !!n))];
    if (!clips.length && eligible.length) clips.push(eligible[0].name);
    if (!clips.length) throw new Error('clips');
    const file = join(dir, 'rig.glb');
    await runVpkmerge(['model', 'export', '--vpk', base, '--entry', entry, ...clips.flatMap(name => ['--clip', name]), '--max-texture', '512', '--out', file]);
    const sockets = await exportModelAttachments(base, base, entry);
    const { out, count } = attachSockets(await fs.readFile(file), sockets);
    const template = join(dir, 'template.glb');
    await fs.writeFile(template, out);
    let output = template, weighted = 0;
    if (packing || req.action === 'fit') {
        const script = join(app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources'), 'vpkmerge', 'skin-doctor-fit.py');
        await promisify(execFile)(await blenderPath(), ['-b', '--factory-startup', '--disable-autoexec', '--python-exit-code', '1', '--python', script, '--', part, String(io?.nativeRig ? 12 : io?.passes ?? 0), ...(io?.nativeRig ? ['native'] : part === 'body' && io?.input && !req.skinSources.length ? ['match'] : [])],
            { cwd: dir, windowsHide: true, timeout: 180000, maxBuffer: 4000000 });
        output = join(dir, 'fit.glb');
        weighted = z.number().int().positive().parse(JSON.parse(await fs.readFile(join(dir, 'result.json'), 'utf8')).weighted);
    }
    await validateGlb(output);
    const data = await fs.readFile(output);
    const rig = inspectGlb(data);
    const parts = part === 'both' ? ['body', 'gun'] : [part];
    if (!parts.every(name => rig.nodes.some(n => n.name === name && n.mesh !== undefined && n.skin !== undefined))
        || !clips.every(name => rig.animations?.some(a => a.name === name))
        || rig.nodes.filter(n => n.name?.startsWith('socket_')).length < count) throw new Error('rig');
    if (packing) return { state: 'validated', weighted, attachments: count, clips: clips.length };
    if (io) return { state: 'exported', path: await io.save(data), weighted, attachments: count, clips: clips.length };
    const choice = await showSaveDialog({ defaultPath: req.heroName.replace(/[^\w-]/g, '_') + '_' + part + '_' + req.action + '.glb',
        filters: [{ name: 'GLB', extensions: ['glb'] }] });
    if (choice.canceled || !choice.filePath) return { state: 'cancelled' };
    if (!choice.filePath.toLowerCase().endsWith('.glb')) throw new Error('glb');
    await fs.writeFile(choice.filePath, data, { flag: 'wx' });
    return { state: 'exported', path: choice.filePath, weighted, attachments: count, clips: clips.length };
}
