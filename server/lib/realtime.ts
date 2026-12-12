import type { Response } from 'express';

export type RealtimeTopic = 'team_updated' | 'settings_updated' | 'orders_updated';

interface SseClient {
  id: number;
  role: 'team' | 'admin';
  teamId?: string;
  res: Response;
}

let clientCounter = 0;
const clients = new Map<number, SseClient>();

export function registerSseClient(params: {
  role: 'team' | 'admin';
  teamId?: string;
  res: Response;
}): () => void {
  clientCounter += 1;
  const id = clientCounter;
  const entry: SseClient = {
    id,
    role: params.role,
    teamId: params.teamId,
    res: params.res,
  };
  clients.set(id, entry);

  const keepAlive = setInterval(() => {
    try {
      entry.res.write(': ping\n\n');
    } catch {
      clients.delete(id);
      clearInterval(keepAlive);
    }
  }, 25_000);

  return () => {
    clearInterval(keepAlive);
    clients.delete(id);
  };
}

export function broadcastRealtimeEvent(
  topic: RealtimeTopic,
  targetTeamId?: string,
): void {
  const payload = `event: ${topic}\ndata: ${JSON.stringify({ topic, teamId: targetTeamId ?? null, ts: Date.now() })}\n\n`;

  for (const [id, client] of clients.entries()) {
    const matches =
      client.role === 'admin' ||
      topic === 'settings_updated' ||
      (client.role === 'team' && targetTeamId && client.teamId === targetTeamId);

    if (!matches) continue;

    try {
      client.res.write(payload);
    } catch {
      clients.delete(id);
    }
  }
}

export function disconnectTeamSseClients(teamId: string): void {
  for (const [id, client] of clients.entries()) {
    if (client.role === 'team' && client.teamId === teamId) {
      clients.delete(id);
      try {
        client.res.end();
      } catch {
        // Ignore already-closed stream
      }
    }
  }
}

export function getSseClientCount(): number {
  return clients.size;
}

