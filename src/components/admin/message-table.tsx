import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatTime } from "@/lib/format";

export type MessageRow = {
  id: string;
  createdAt: string;
  sentAt: string | null;
  recipient: string;
  channel: string;
  toAddress: string;
  templateKey: string;
  status: string;
  attempts: number;
  lastError: string | null;
  body: string;
  manual: boolean;
  fallbackOfId: string | null;
  student?: { name: string };
};

const STATUS_VARIANT: Record<string, "default" | "secondary" | "destructive" | "outline"> = {
  SENT: "default",
  QUEUED: "secondary",
  SENDING: "secondary",
  FAILED: "destructive",
  CANCELLED: "outline",
};

// The notification history: used on the student page and the outbox.
export function MessageTable({ messages }: { messages: MessageRow[] }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Created</TableHead>
          {messages[0]?.student && <TableHead>Student</TableHead>}
          <TableHead>To</TableHead>
          <TableHead>Channel</TableHead>
          <TableHead>Template</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>Attempts</TableHead>
          <TableHead>Body</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {messages.map((m) => (
          <TableRow key={m.id} className="align-top">
            <TableCell className="whitespace-nowrap">{formatTime(m.createdAt)}</TableCell>
            {m.student && <TableCell>{m.student.name}</TableCell>}
            <TableCell>
              {m.recipient}
              <div className="text-xs text-muted-foreground">{m.toAddress}</div>
            </TableCell>
            <TableCell>
              {m.channel}
              {m.fallbackOfId && <div className="text-xs text-muted-foreground">fallback</div>}
              {m.manual && <div className="text-xs text-muted-foreground">manual resend</div>}
            </TableCell>
            <TableCell className="text-xs">{m.templateKey}</TableCell>
            <TableCell>
              <Badge variant={STATUS_VARIANT[m.status]}>{m.status}</Badge>
              {m.sentAt && <div className="text-xs text-muted-foreground">{formatTime(m.sentAt)}</div>}
              {m.lastError && <div className="text-xs text-destructive">{m.lastError}</div>}
            </TableCell>
            <TableCell>{m.attempts}</TableCell>
            <TableCell className="max-w-md text-xs whitespace-pre-wrap">{m.body}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
