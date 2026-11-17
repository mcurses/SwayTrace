/**
 * E60.3 — which room a position frame belongs to.
 *
 * The frame only *asks* for a room. It gets that room when the socket's
 * session really is a member; in every other case (no room named, a room
 * that does not exist, someone else's room or private session) the frame
 * stays in the sender's private session, whose key is the session id and
 * which nobody else can be in.
 */
export function resolveFrameRoom(
    session: string,
    claimedRoomId: unknown,
    isMember: (roomId: string, session: string) => boolean,
): string {
    if (typeof claimedRoomId === 'string' && claimedRoomId.length > 0
        && claimedRoomId !== session && isMember(claimedRoomId, session)) {
        return claimedRoomId;
    }
    return session;
}
