// Rules shared by the browser judge and the Node scripts. The README explains
// the trust model.
import { sha256 } from '@noble/hashes/sha2.js';

// Not a secret: this only keeps hidden tests out of casual view in the network
// tab. Correctness rests on digests and proofs, not on this key. A hand-written
// stream is used because crypto.subtle is missing on plain-HTTP school networks.
const PACK_KEY = 'pysprout-pack-v1';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const toHex = (bytes) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

/** @param {string} text */
export const sha256Text = (text) => toHex(sha256(encoder.encode(text)));

// Exactly the characters Python's str.split() treats as whitespace.
const WHITESPACE =
  // oxlint-disable-next-line no-control-regex -- \x1c-\x1f are part of that list.
  /[\t-\r\x1c-\x20\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/;

/** @param {string} text */
export const normalizeOutput = (text) =>
  text.replaceAll('\r', '').split(WHITESPACE).filter(Boolean).join(' ');

/**
 * @param {string} questionId
 * @param {number} hiddenIndex
 * @param {string} normalized
 */
export const hiddenTestDigest = (questionId, hiddenIndex, normalized) =>
  sha256Text(`pysprout-test-v1\0${questionId}\0${hiddenIndex}\0${normalized}`);

/**
 * The record of a solved question. It can only be computed from the correct
 * output of every test, visible and hidden, in order.
 * @param {string} questionId
 * @param {string[]} normalizedOutputs
 */
export const completionProof = (questionId, normalizedOutputs) =>
  sha256Text(`pysprout-proof-v1\0${questionId}\0${normalizedOutputs.join('\0')}`);

/** @param {string} proof */
export const proofCommitment = (proof) => sha256Text(`pysprout-commit-v1\0${proof}`);

/**
 * @param {{ proofCommitment: string }} problem
 * @param {unknown} proof
 */
export const isValidProof = (problem, proof) =>
  typeof proof === 'string' && proofCommitment(proof) === problem.proofCommitment;

/**
 * XORs bytes with the pack's keystream. Applying it twice restores the original.
 * @param {string} questionId
 * @param {Uint8Array} bytes
 */
function applyKeystream(questionId, bytes) {
  for (let block = 0; block * 32 < bytes.length; block++) {
    const stream = sha256(encoder.encode(`${PACK_KEY}\0${questionId}\0${block}`));
    const start = block * 32;
    for (let i = 0; i < 32 && start + i < bytes.length; i++) {
      bytes[start + i] ^= stream[i];
    }
  }
  return bytes;
}

/**
 * @param {string} questionId
 * @param {unknown} pack
 * @returns {string} Base64 text for a pack file.
 */
export const sealPack = (questionId, pack) =>
  Buffer.from(
    applyKeystream(questionId, encoder.encode(JSON.stringify(pack))),
  ).toString('base64');

/**
 * @param {string} questionId
 * @param {string} sealed Base64 text from a pack file.
 */
export const unsealPack = (questionId, sealed) =>
  JSON.parse(
    decoder.decode(
      applyKeystream(
        questionId,
        Uint8Array.from(atob(sealed), (char) => char.charCodeAt(0)),
      ),
    ),
  );

const BEGINNER_NOTES = {
  NameError:
    'Python does not know this name. Check its spelling and whether it has been given a value.',
  SyntaxError:
    'Python could not understand this line. Check brackets, quotes, colons and indentation nearby.',
  IndentationError:
    'Python expected the blocks of code to line up differently. Check the spaces at the start of nearby lines.',
  ValueError:
    'Python could not turn one of the input values into the type your code requested.',
  TypeError: 'This operation was used with a kind of value it does not support.',
  IndexError:
    'Your code tried to use a position outside the available text or list.',
  ZeroDivisionError: 'Your code tried to divide by zero.',
};

/**
 * Exception text can quote student-controlled values, so "raise ValueError(input())"
 * would otherwise print a hidden input. Hidden tests report only the error's type.
 * @param {string} verdict
 * @param {{ kind: string, line: number | null, text: string } | null | undefined} error
 * @param {boolean} visible
 */
/** A short beginner's explanation of an error type, if there is one. */
export const beginnerNote = (kind) => BEGINNER_NOTES[kind] ?? null;

export function friendlyMessage(verdict, error, visible) {
  if (verdict === 'time_limit')
    return 'Your program kept running for too long. Check for a loop that never ends.';
  if (verdict === 'memory_limit')
    return 'Your program used too much memory. Check whether a list or other value is growing too large.';
  if (verdict === 'output_limit')
    return 'Your program printed too much text. Check for a loop that prints forever.';
  if (verdict !== 'runtime_error')
    return 'Your output did not match the expected answer.';
  const kind = error?.kind ?? 'Exception';
  const note = BEGINNER_NOTES[kind];
  const summary = visible
    ? error?.text || 'Python could not run this code.'
    : kind === 'Exception'
      ? 'Your program stopped with an error.'
      : `${kind}.`;
  const detail = note ? `${summary} ${note}` : summary;
  return error?.line ? `Line ${error.line}: ${detail}` : detail;
}
