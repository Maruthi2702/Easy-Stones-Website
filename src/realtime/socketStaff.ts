/**
 * Who a presence socket is (was `resolveSocketStaff` in server.ts): a customer token, a deactivated
 * account, a temporary password or an ended session is "nobody". Also whether this person may see
 * the online list (Users & Roles' own permission). Used by Render's Socket.IO and the WebSocket function.
 */
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import * as staffData from '../db/staff/index.ts';
import { sessionIsCurrent } from '../services/staffSession.ts';
import { readSocketToken } from '../services/shortTokens.ts';
import { canOpenArea } from '../utils/usersAccess.ts';
import { TEAM_PERMISSION } from '../utils/teamAccess.ts';

export async function resolveSocketStaff(token: string | null | undefined, secret: string = process.env.JWT_SECRET!) {
  if (!token) return null;
  // The page's socket token, or (an older tab) the session token itself.
  const decoded = readSocketToken(token, secret) || (jwt.verify(token, secret) as jwt.JwtPayload);
  const userId = decoded.userId || decoded.id || decoded.sub;
  if (!userId || decoded.type === 'customer' || !mongoose.isValidObjectId(userId)) return null;
  const user = await staffData.userById(userId, { select: 'role isActive mustChangePassword sessionVersion' });
  if (!user || user.isActive === false || user.mustChangePassword || !sessionIsCurrent(decoded, user)) return null;
  const role = await staffData.findRole({ name: String(user.role || '').trim().toLowerCase() }, { select: 'permissions' });
  const asUser = { permissions: (role?.permissions || []) as string[] };
  return {
    userId: String(user._id),
    canSeePresence: canOpenArea(asUser, 'users') || asUser.permissions.includes(TEAM_PERMISSION)
  };
}
