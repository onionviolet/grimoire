import { parseExpressionAt, type Expression } from 'acorn';
import { z } from 'zod/v4';
import type { SkowtDetails } from '../../../src/types/skinDoctor';
import { skowtRateLimiter } from './rateLimiter';

const name = z.string().trim().min(1).max(160);
const seconds = z.number().nonnegative().max(86400);
const model = z.object({
    bones: z.int().nonnegative(),
    vertices: z.int().positive(),
    heightM: z.number().positive(),
    props: z.array(z.object({
        label: name,
        moves: z.record(name, z.tuple([seconds, seconds])).default({}),
    })).max(64).default([]),
    animations: z.array(z.object({ name, seconds, mode: name })).max(512).default([]),
});

// Read a bounded data literal, never execute the page or resolve its references.
function literal(node: Expression, depth = 0): unknown {
    if (depth > 16) throw new Error('source');
    if (node.type === 'Literal') return node.value;
    if (node.type === 'AssignmentExpression' && node.operator === '=' && node.left.type === 'MemberExpression'
        && node.left.object.type === 'Identifier' && node.left.object.name === '$R') {
        return literal(node.right, depth + 1);
    }
    if (node.type === 'ArrayExpression') return node.elements.map(item =>
        item && item.type !== 'SpreadElement' ? literal(item, depth + 1) : null);
    if (node.type !== 'ObjectExpression') return undefined;
    const data: Record<string, unknown> = Object.create(null);
    for (const prop of node.properties) {
        if (prop.type !== 'Property' || prop.computed || prop.kind !== 'init' || prop.method) continue;
        const key = prop.key.type === 'Identifier' ? prop.key.name
            : prop.key.type === 'Literal' ? prop.key.value : null;
        if (typeof key === 'string' && key !== '__proto__') data[key] = literal(prop.value as Expression, depth + 1);
    }
    return data;
}

const validId = /^[a-zA-Z0-9]{9}$/;
export function parseSkowtPage(html: string, id: string): SkowtDetails {
    if (!validId.test(id)) throw new Error('source');
    const marker = 'publicId:"' + id + '",';
    let offset = -1;
    for (let start = html.indexOf(marker); start >= 0; start = html.indexOf(marker, start + marker.length)) {
        // Related outfits follow the selected model in the same script.
        const prefix = html.slice(start + marker.length, start + 2048);
        const match = /^name:"(?:[^"\\]|\\.)*",extension:"glb",size:\d+,[^{}]*metadata:\$R\[\d+\]=\{[^{}]*model:\$R\[\d+\]=(?=\{)/.exec(prefix);
        if (match) {
            offset = start + marker.length + match[0].length;
            break;
        }
    }
    if (offset < 0) throw new Error('source');
    const node = parseExpressionAt(html.slice(offset, offset + 192 * 1024), 0, { ecmaVersion: 2022 });
    const { bones, vertices, heightM, animations, props } = model.parse(literal(node));
    return {
        bones, vertices, heightM,
        animations: animations.map(({ name, seconds, mode }) => ({ name, seconds, loop: mode === 'loop' })),
        props: props.map(({ label, moves }) => ({ label, windows: Object.entries(moves)
            .filter(([, [start, end]]) => start <= end)
            .map(([clip, [start, end]]) => ({ clip, start, end })) })),
    };
}

export async function inspectSkowt(id: string): Promise<SkowtDetails> {
    if (!validId.test(id) || !skowtRateLimiter.tryAcquire()) throw new Error('source');
    const response = await fetch('https://skowt.cc/a/' + id, {
        credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(12000),
    });
    const reader = response.body?.getReader();
    if (!reader) throw new Error('source');
    try {
        if (!response.ok || !response.headers.get('content-type')?.startsWith('text/html')) throw new Error('source');
        const chunks: Uint8Array[] = [];
        let size = 0;
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > 2 * 1024 * 1024) throw new Error('source');
            chunks.push(value);
        }
        return parseSkowtPage(Buffer.concat(chunks).toString('utf8'), id);
    } finally {
        await reader.cancel().catch(() => {});
    }
}
