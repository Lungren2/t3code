/** The only project data Cove accepts. No provider or native thread identifiers. */
export type CoveSubject = { title: string; repo: string };
/** Subject is the index in the room's immutable thread list, never a provider identifier. */
export type CoveMessage = { subject: number; role: "user" | "assistant"; text: string };
type CoveContribution = { text: string; messages?: readonly CoveMessage[] };
export type CoveAction =
  | { type: "disconnect" | "list" }
  | (CoveContribution & {
      type: "share";
      title: string;
      subjects: readonly CoveSubject[];
      recipient: string;
    })
  | (CoveContribution & { type: "reply"; id: string; revision: number })
  | { type: "read" | "remove"; id: string };
export type CoveRoom = {
  id: string;
  title: string;
  subjects: readonly CoveSubject[];
  owner: string;
  recipient: string;
  next: string;
  revision: number;
};
export type CovePost = CoveContribution & { author: string; revision: number };
export type CoveResult = {
  login: string;
  rooms?: readonly CoveRoom[];
  room?: CoveRoom;
  posts?: readonly CovePost[];
};
export const coveRepoPattern = /^[a-z0-9-]{1,39}\/[a-z0-9_.-]{1,100}$/i;
export const coveLoginPattern = /^[a-z0-9-]{1,39}$/i;
