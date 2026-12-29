-- WHY: Enable pgvector >= 0.8.0 automatically whenever local Docker Postgres initializes
-- so hybrid vector + Arabic/English full text migrations run without manual setup.
CREATE EXTENSION IF NOT EXISTS vector;
