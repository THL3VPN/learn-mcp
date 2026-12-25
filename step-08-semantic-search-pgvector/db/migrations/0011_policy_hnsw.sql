-- Match the cosine distance operator used by search_sales_policy.
CREATE INDEX policy_passages_cosine_hnsw
  ON public.policy_passages USING hnsw (embedding vector_cosine_ops);
ANALYZE public.policy_passages;
