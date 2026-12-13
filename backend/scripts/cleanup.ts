import 'reflect-metadata';
import { Db } from '../src/db';
import { CrmService } from '../src/crm.service';
import { FilesService } from '../src/files';
async function main() {
  const db = new Db();
  try {
    console.log(await new FilesService(new CrmService(db)).cleanup());
  } finally {
    await db.onModuleDestroy();
  }
}
main().catch(() => {
  console.error('Cleanup failed');
  process.exitCode = 1;
});
