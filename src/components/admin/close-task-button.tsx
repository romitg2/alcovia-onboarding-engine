"use client";

import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";

// For when the CRO has made the call. Tasks also close themselves when the family acts.
export function CloseTaskButton({ taskId }: { taskId: string }) {
  const utils = trpc.useUtils();
  const close = trpc.admin.closeTask.useMutation({ onSuccess: () => utils.invalidate() });
  return (
    <Button
      className="mt-2"
      size="sm"
      variant="outline"
      disabled={close.isPending}
      onClick={() => close.mutate({ taskId })}
    >
      Mark done
    </Button>
  );
}
