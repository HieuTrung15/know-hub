
import { testConnection } from "../server/ai/service";

if (process.env.RUN_PAID_AI_TEST !== "1") {
  console.log("Đặt RUN_PAID_AI_TEST=1 để cho phép một lượt dùng API thật.");
  process.exit(0);
}
try {
  const result = await testConnection(process.env);
  console.log("API AI trả về JSON đúng schema từ " + result.provider + " / " + result.model + ".");
} catch (error) {
  console.error(error instanceof Error ? error.message : "Kiểm tra thất bại.");
  process.exitCode = 1;
}
