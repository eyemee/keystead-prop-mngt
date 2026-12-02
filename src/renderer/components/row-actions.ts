import { useAction, useConfirm } from './ui';
import { useSession } from '../session';

/**
 * Helpers for building a table row's ⋯ menu: open a global form, run an action with a
 * toast, or ask first for anything destructive.
 */
export function useRowActions() {
  const { open } = useSession();
  const { run } = useAction();
  const confirm = useConfirm();
  return {
    open,
    run,
    /** Ask for confirmation, then run. Destructive by default. */
    ask: async (question: string, fn: () => Promise<unknown>, success: string, ok = 'Delete', danger = true) => {
      if (await confirm(question, { danger, ok })) await run(fn, success);
    },
  };
}
