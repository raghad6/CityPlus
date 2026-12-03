const MAILPIT_API = process.env.MAILPIT_API_URL || 'http://127.0.0.1:8025/api/v1';

export interface MailpitAddress {
  Name: string;
  Address: string;
}

export interface MailpitSummary {
  ID: string;
  MessageID: string;
  From: MailpitAddress;
  To: MailpitAddress[];
  Subject: string;
  Snippet: string;
  Attachments: number;
}

export interface MailpitAttachment {
  PartID: string;
  FileName: string;
  ContentType: string;
  Size: number;
}

export interface MailpitMessage {
  ID: string;
  MessageID: string;
  From: MailpitAddress;
  To: MailpitAddress[];
  Subject: string;
  Text: string;
  HTML: string;
  Attachments: MailpitAttachment[];
}

export async function clearMailpit(): Promise<void> {
  const res = await fetch(`${MAILPIT_API}/messages`, { method: 'DELETE' });
  if (!res.ok) {
    throw new Error(`Mailpit clear failed with status ${res.status}`);
  }
}

export async function listMailpitMessages(): Promise<MailpitSummary[]> {
  const res = await fetch(`${MAILPIT_API}/messages`);
  if (!res.ok) {
    throw new Error(`Mailpit list failed with status ${res.status}`);
  }
  const body = (await res.json()) as { messages?: MailpitSummary[] };
  return body.messages ?? [];
}

export async function getMailpitMessage(id: string): Promise<MailpitMessage> {
  const res = await fetch(`${MAILPIT_API}/message/${id}`);
  if (!res.ok) {
    throw new Error(`Mailpit message fetch failed (${id}): ${res.status}`);
  }
  return (await res.json()) as MailpitMessage;
}

export async function downloadMailpitAttachment(messageId: string, partId: string): Promise<Buffer> {
  const res = await fetch(`${MAILPIT_API}/message/${messageId}/part/${partId}`);
  if (!res.ok) {
    throw new Error(`Mailpit attachment fetch failed (${messageId}/${partId}): ${res.status}`);
  }
  return Buffer.from(await res.arrayBuffer());
}
