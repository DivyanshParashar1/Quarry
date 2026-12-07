import { getJson, send } from './http';

export interface ChatSession {
  id: string;
  title: string;
  status: string;
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'tool' | 'system';
  content: string;
  meta: Record<string, unknown>;
  createdAt: string;
}

export interface ChatState {
  session: ChatSession;
  messages: ChatMessage[];
  running: boolean;
}

export const listChatSessions = (): Promise<ChatSession[]> =>
  getJson<{ sessions: ChatSession[] }>('/api/chat/sessions').then((r) => r.sessions);
export const getChat = (id: string): Promise<ChatState> =>
  getJson<ChatState>(`/api/chat/sessions/${id}`);
export const createChat = (): Promise<ChatSession> =>
  send<ChatSession>('/api/chat/sessions', 'POST', {});
export const postMessage = (id: string, text: string): Promise<unknown> =>
  send(`/api/chat/sessions/${id}/messages`, 'POST', { text });
export const stopChat = (id: string): Promise<unknown> =>
  send(`/api/chat/sessions/${id}/stop`, 'POST');
