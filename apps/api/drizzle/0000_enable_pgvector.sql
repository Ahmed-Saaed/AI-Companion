-- WHY SEPARATE 0000 MIGRATION:
-- PostgreSQL must register the pgvector extension before 0001_init_schema.sql creates
-- vector(1536) columns and HNSW cosine indexes.
CREATE EXTENSION IF NOT EXISTS vector;
