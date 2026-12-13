export interface RoomCredentials {
  roomId: string;
  token: string;
}

export function parseRoomConnectionInput(
  rawInput: string,
  explicitToken?: string,
): RoomCredentials | null {
  const trimmed = rawInput.trim();
  const tok = explicitToken?.trim() ?? '';
  if (!trimmed) return null;

  if (
    trimmed.includes('room=') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://')
  ) {
    try {
      const url = new URL(
        trimmed.startsWith('http://') || trimmed.startsWith('https://')
          ? trimmed
          : `https://chijian.local/${trimmed.replace(/^\/+/, '')}`,
      );
      const r = url.searchParams.get('room')?.trim();
      const t = url.searchParams.get('token')?.trim() || tok;
      if (r && t) {
        return { roomId: r.toLowerCase(), token: t };
      }
    } catch {
      // Fall through to delimiter parsing
    }
  }

  const pairMatch = trimmed.match(/^([a-zA-Z0-9_-]{3,48})[:\s]+([a-zA-Z0-9_-]{8,128})$/);
  if (pairMatch) {
    return { roomId: pairMatch[1].toLowerCase(), token: pairMatch[2] };
  }

  if (/^[a-zA-Z0-9_-]{3,48}$/.test(trimmed) && tok) {
    return { roomId: trimmed.toLowerCase(), token: tok };
  }

  return null;
}
