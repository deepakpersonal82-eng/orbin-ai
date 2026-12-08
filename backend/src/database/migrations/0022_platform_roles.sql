INSERT INTO roles(code,tier) VALUES('platform_admin','platform'),('platform_finance','platform'),('platform_security','platform') ON CONFLICT(code) DO NOTHING;
