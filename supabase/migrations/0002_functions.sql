create or replace function match_evidence(
  query_embedding vector(1536),
  match_repo_id uuid,
  match_count int default 8,
  min_similarity float default 0.72
) returns table (
  evidence_node_id uuid,
  chunk_text text,
  similarity float
) language sql stable as $$
  select ee.evidence_node_id, ee.chunk_text,
         1 - (ee.embedding <=> query_embedding) as similarity
  from evidence_embeddings ee
  join evidence_nodes en on en.id = ee.evidence_node_id
  where en.repo_id = match_repo_id
    and 1 - (ee.embedding <=> query_embedding) >= min_similarity
  order by ee.embedding <=> query_embedding
  limit match_count;
$$;