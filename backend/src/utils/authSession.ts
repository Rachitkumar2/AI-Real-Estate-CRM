import { createHash } from 'node:crypto';
import bcrypt from 'bcrypt';

const prefix = 'session-v1:';
const digest = (token: string) => createHash('sha256').update(token).digest('base64');

export function readSession(stored: string): { id?: string; hash: string } {
  if (!stored.startsWith(prefix)) return { hash: stored };
  const [id, hash] = stored.slice(prefix.length).split(':');
  return { id, hash };
}

export async function hashRefreshToken(token: string, sessionId: string): Promise<string> {
  // Hash the complete JWT into a fixed-width value before bcrypt.
  return `${prefix}${sessionId}:${await bcrypt.hash(digest(token), 10)}`;
}

export function compareRefreshToken(token: string, stored: string): Promise<boolean> {
  const { id, hash } = readSession(stored);
  return bcrypt.compare(id ? digest(token) : token, hash);
}
