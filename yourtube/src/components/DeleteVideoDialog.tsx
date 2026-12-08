import React from "react";
import { AlertTriangle, Loader2 } from "lucide-react";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";

export interface DeleteVideoDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  videoTitle?: string;
  isDeleting?: boolean;
  onConfirm: () => void | Promise<void>;
}

export default function DeleteVideoDialog({
  open,
  onOpenChange,
  videoTitle,
  isDeleting = false,
  onConfirm,
}: DeleteVideoDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (isDeleting) return;
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-red-600">
            <AlertTriangle className="w-5 h-5 flex-shrink-0" />
            <span>Delete Video Permanently?</span>
          </DialogTitle>
          <DialogDescription asChild>
            <div className="space-y-2 pt-2 text-sm text-muted-foreground">
              <p>
                Are you sure you want to permanently delete{" "}
                <strong className="text-foreground">
                  {videoTitle ? `"${videoTitle}"` : "this video"}
                </strong>
                ?
              </p>
              <p className="text-xs">
                This action cannot be undone. The video file and its comments, likes, and watch history associations will be permanently removed.
              </p>
            </div>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="flex gap-2 justify-end pt-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isDeleting}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={isDeleting}
            onClick={onConfirm}
          >
            {isDeleting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" />
                Deleting...
              </>
            ) : (
              "Delete Video"
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
