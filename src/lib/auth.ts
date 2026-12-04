import { beginMfa, mfaFactor } from "./mfa";
import { createSessionToken, verifySessionToken } from "./session";
import { signingSecret } from "./security-secret";
import { hashSync, compareSync } from "bcryptjs";
import { cookies } from "next/headers";
import {
  getUserByEmail,
  getUserById,
  getUserCount,
  createUser,
  updateUserPassword,
  revokeUserSessions,
  getInvitationByCode,
  markInvitationUsed,
} from "./db";

const COOKIE_NAME = "mail_session";

export function isFirstUser(): boolean {
  return getUserCount() === 0;
}

export async function signUp(email: string, password: string, inviteCode?: string) {
  signingSecret();
  const existing = getUserByEmail(email);
  if (existing) {
    return { error: "Email already registered" };
  }

  const firstUser = isFirstUser();

  if (firstUser && process.env.NODE_ENV === "production" && process.env.ALLOW_INITIAL_SETUP !== "true") return {error:"Initial setup is disabled"};

  if (firstUser) {
    // First user becomes admin, no invite code needed
    const hash = hashSync(password, 10);
    const user = createUser(email, hash, "admin");
    const token = await createSessionToken(user.id);
    await setSessionCookie(token);
    return { user: { id: user.id, email: user.email, role: user.role } };
  }

  // Subsequent users need an invite code
  if (!inviteCode) {
    return { error: "Invitation code is required" };
  }

  const invitation = getInvitationByCode(inviteCode);
  if (!invitation) {
    return { error: "Invalid or expired invitation code" };
  }
  if (invitation.email !== email) {
    return { error: "This invitation was sent to a different email" };
  }

  const hash = hashSync(password, 10);
  const user = createUser(email, hash, "user");
  markInvitationUsed(invitation.id);

  const token = await createSessionToken(user.id);
  await setSessionCookie(token);
  return { user: { id: user.id, email: user.email, role: user.role } };
}

export async function signIn(email: string, password: string) {
  signingSecret();
  const user = getUserByEmail(email);
  if (!user) {
    return { error: "Invalid email or password" };
  }
  if (!compareSync(password, user.password_hash)) {
    return { error: "Invalid email or password" };
  }
  if (mfaFactor(user.id)) {
    const cookieStore = await cookies();
    cookieStore.delete(COOKIE_NAME);
    try {
      const challenge = await beginMfa(user.id, "login");
      cookieStore.set("mail_mfa",challenge.token,{httpOnly:true,secure:process.env.NODE_ENV==="production",sameSite:"strict",path:"/api/auth/mfa",maxAge:300});
      return {mfaRequired:true as const,method:challenge.method,maskedEmail:challenge.maskedEmail,emailSent:challenge.emailSent,error:undefined};
    } catch {return {error:"mfa_start_failed"};}
  }
  return finishSignIn(user.id);

}

export async function finishSignIn(id:number,expectedVersion?:number) {
  const token=await createSessionToken(id,expectedVersion);
  await setSessionCookie(token);
  const user=getUserById(id)!;
  return {user:{id:user.id,email:user.email,role:user.role},error:undefined};
}

export async function getSession() {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(COOKIE_NAME)?.value;
    if (!token) return null;
    return verifySessionToken(token);
  } catch {
    return null;
  }
}

export async function signOut() {
  const session = await getSession();
  if (session) revokeUserSessions(session.id);
  const cookieStore = await cookies();
  cookieStore.delete(COOKIE_NAME);
}

export async function changePassword(userId: number, currentPassword: string, newPassword: string) {
  const user = getUserById(userId);
  if (!user) {
    return { error: "User not found" };
  }
  if (!compareSync(currentPassword, user.password_hash)) {
    return { error: "Current password is incorrect" };
  }
  const hash = hashSync(newPassword, 10);
  updateUserPassword(userId, hash);
  return { success: true };
}

async function setSessionCookie(token: string) {
  const cookieStore = await cookies();
  cookieStore.set(COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 60 * 60 * 24 * 7,
    path: "/",
  });
}
