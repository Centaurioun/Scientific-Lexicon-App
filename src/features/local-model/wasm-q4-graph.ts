/**
 * Compatibility for the one com.microsoft::GatherBlockQuantized in our Q4
 * export (opset 21). The locked browser WASM build has no kernel for it.
 * Run only after the resolver has verified the original graph's SHA-256.
 * The external weights and WebGPU graph stay untouched.
 */
export const WASM_Q4_GRAPH_SHA256 =
  'f9eeba97acddf139b8ee2ddf04bc30dceafa88de93fadf74d7644e0d61a477a9';

// Only the protobuf fields needed to emit a fixed ONNX NodeProto sequence.
// All strings and numbers below are internal, with no user-derived values.
function varint(n: number): number[] {
  return n < 128 ? [n] : [(n & 127) | 128, ...varint(n >>> 7)];
}

function field(tag: number, value: string | number[]): number[] {
  const bytes = typeof value === 'string' ? [...new TextEncoder().encode(value)] : value;
  return [...varint(tag * 8 + 2), ...varint(bytes.length), ...bytes];
}

function integer(name: string, value: number): number[] {
  // AttributeProto: name, i, type=INT.
  return field(5, [...field(1, name), 24, ...varint(value), 160, 1, 2]);
}

function gatherAndDequantize(): number[] {
  const nodes: number[] = [];
  function node(op: string, name: string, inputs: string[], attributes: number[] = [], output = 'tf_q4_' + name) {
    nodes.push(...field(1, [
      ...inputs.flatMap(input => field(1, input)), ...field(2, output),
      ...field(3, 'tf_q4_' + name), ...field(4, op), ...attributes,
    ]));
    return output;
  }
  function constant(name: string, type: 'uint8' | 'int64', values: number[]) {
    // TensorProto: dims, data_type, raw_data. Shape values are little endian.
    const raw = type === 'uint8' ? values : values.flatMap(v => [v & 255, v >>> 8, 0, 0, 0, 0, 0, 0]);
    const tensor = [8, values.length, 16, type === 'uint8' ? 2 : 7, ...field(9, raw)];
    return node('Constant', name, [], field(5, [
      ...field(1, 'value'), ...field(5, tensor), 160, 1, 4, // type=TENSOR
    ]));
  }

  const axis = constant('axis', 'int64', [3]);
  const mask = constant('mask', 'uint8', [15]);
  const shift = constant('shift', 'uint8', [4]);
  const gather = (suffix: string) => node('Gather', suffix,
    ['model_embed_tokens_weight_' + suffix, 'input_ids']);
  function unpack(suffix: string, blockWidth: number) {
    // Gather first: only [batch, tokens] rows, never the 262144-row table.
    const row = node('Unsqueeze', suffix + '_bytes', [gather(suffix), axis]);
    const low = node('BitwiseAnd', suffix + '_low', [row, mask]);
    const high = node('BitShift', suffix + '_high', [row, shift],
      field(5, [...field(1, 'direction'), ...field(4, 'RIGHT'), 160, 1, 3]));
    const pair = node('Concat', suffix + '_pairs', [low, high], integer('axis', 3));
    const shape = constant(suffix + '_shape', 'int64', [0, 0, 16, blockWidth]);
    const blocks = node('Reshape', suffix + '_blocks', [pair, shape]);
    return node('Cast', suffix + '_float', [blocks], integer('to', 1));
  }

  // 512 dimensions = 16 blocks of 32, each with one zero point and scale.
  const centered = node('Sub', 'centered', [unpack('quant', 32), unpack('zp', 1)]);
  const scales = node('Unsqueeze', 'scale_blocks', [gather('scales'), axis]);
  const scaled = node('Mul', 'scaled', [centered, scales]);
  const shape = constant('output_shape', 'int64', [0, 0, 512]);
  node('Reshape', 'embeddings', [scaled, shape], [], '/model/embed_tokens/Gather/output_0');
  return nodes;
}

export function adaptPinnedQ4GraphForWasm(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  // Exact wire layout for WASM_Q4_GRAPH_SHA256. Preserve every other field
  // byte-for-byte, including metadata unknown to older ONNX decoders.
  const graphLengthOffset = 16;
  const graphLength = 490698;
  const start = 3717;
  const end = 4010;
  if (bytes.length !== 490742 || bytes[15] !== 58 ||
      !varint(graphLength).every((v, i) => bytes[graphLengthOffset + i] === v) ||
      new TextDecoder().decode(bytes.subarray(start + 184, start + 204)) !== 'GatherBlockQuantized') {
    throw new Error('Unexpected pinned Q4 graph layout for WASM.');
  }

  const replacement = gatherAndDequantize();
  const delta = replacement.length - (end - start);
  const result = new Uint8Array(bytes.length + delta);
  result.set(bytes.subarray(0, start));
  result.set(varint(graphLength + delta), graphLengthOffset);
  result.set(replacement, start);
  result.set(bytes.subarray(end), start + replacement.length);
  return result;
}
