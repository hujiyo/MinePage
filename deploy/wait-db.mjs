// 等数据库就绪：连得上并且库存在才算成功。
//
// 由 deploy/entrypoint.sh 循环调用，退出码 0 = 可以启动应用。
// 只依赖 mysql2（镜像里有），不额外装 mysql 客户端。
import mysql from 'mysql2/promise';

const cfg = {
  host: process.env.MYSQL_HOST || 'db',
  port: Number(process.env.MYSQL_PORT || 3306),
  user: process.env.MYSQL_USER || 'minepage',
  password: process.env.MYSQL_PASSWORD || '',
  database: process.env.MYSQL_DATABASE || 'minepage',
  connectTimeout: 3000,
};

try {
  const conn = await mysql.createConnection(cfg);
  await conn.query('SELECT 1');
  await conn.end();
  process.exit(0);
} catch (err) {
  // 首次启动时 MySQL 还在初始化，这里失败是正常的，交给外壳重试
  console.error(`[wait-db] ${err?.code ?? ''} ${err?.message ?? err}`);
  process.exit(1);
}
