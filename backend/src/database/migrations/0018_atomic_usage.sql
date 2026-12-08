CREATE OR REPLACE FUNCTION reserve_usage(p_tenant uuid,p_metric text,p_quantity integer DEFAULT 1) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE limit_value integer; used_value integer;
BEGIN
 SELECT pl.limit_value INTO limit_value FROM subscriptions s JOIN plan_limits pl ON pl.plan_id=s.plan_id WHERE s.tenant_id=p_tenant AND pl.metric=p_metric FOR UPDATE;
 IF limit_value IS NULL OR limit_value=0 THEN RETURN true; END IF;
 SELECT coalesce(sum(quantity),0) INTO used_value FROM usage_events WHERE tenant_id=p_tenant AND event_type=CASE WHEN p_metric='ai_test_runs' THEN 'ai_test_run' ELSE p_metric END;
 IF used_value+p_quantity>limit_value THEN RETURN false; END IF;
 INSERT INTO usage_events(tenant_id,event_type,quantity,metadata) VALUES(p_tenant,CASE WHEN p_metric='ai_test_runs' THEN 'ai_test_run' ELSE p_metric END,p_quantity,jsonb_build_object('reservation',true));
 RETURN true;
END; $$;
