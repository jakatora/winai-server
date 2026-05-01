import 'dotenv/config';
import { runDailyAnalysis } from '../services/scheduler';

console.log('[Script] Triggering manual analysis...');
runDailyAnalysis()
  .then(() => { console.log('[Script] Done!'); process.exit(0); })
  .catch(e => { console.error('[Script] Error:', e); process.exit(1); });
