-- SPA-783: marketing.lead_emails was created without a grant, and tables in
-- the marketing schema get none by default, so lead-cadence (service_role)
-- failed with "permission denied for table lead_emails".
GRANT ALL ON marketing.lead_emails TO service_role;
