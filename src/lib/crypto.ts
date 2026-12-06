import { createHash, createHmac, randomBytes } from 'node:crypto';
import { env } from '../config/env';

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');

export const hashIp = (ip: string) => createHmac('sha256', env.IP_HASH_SECRET).update(ip).digest('hex');
