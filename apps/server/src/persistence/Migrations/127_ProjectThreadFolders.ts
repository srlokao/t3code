import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Sidebar folders a project groups its threads in.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE projection_projects ADD COLUMN thread_folders_json TEXT NOT NULL DEFAULT '[]'`;
});
