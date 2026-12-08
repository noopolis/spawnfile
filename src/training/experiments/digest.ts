import { createHash } from 'node:crypto';

/** Hex SHA-256 of a value's JSON form; names training checkpoints and repair imports. */
export const trainingDigest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
