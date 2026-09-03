import app from "./app.js";
import { env } from "./config/env.js";

app.listen(env.port, () => {
  console.log(`
🚜 AgriNet API is running
📍 Environment: ${env.nodeEnv}
🌐 http://localhost:${env.port}
  `);
});
