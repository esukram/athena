import { publicProcedure, router } from '../trpc.js';

export const explorerRouter = router({
  getStatus: publicProcedure.query(({ ctx }) => ctx.explorerAccess.status()),
});
