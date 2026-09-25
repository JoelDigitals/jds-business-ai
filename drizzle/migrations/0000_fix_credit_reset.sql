CREATE OR REPLACE FUNCTION public.prevent_profile_privilege_escalation()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  -- Block only direct end-user updates; trusted SECURITY DEFINER functions run as owner
  IF current_user IN ('authenticated','anon') THEN
    NEW.plan := OLD.plan;
    NEW.credits := OLD.credits;
    NEW.credits_reset_at := OLD.credits_reset_at;
    NEW.plan_expires_at := OLD.plan_expires_at;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.maybe_reset_credits(_user_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _p public.profiles;
BEGIN
  SELECT * INTO _p FROM public.profiles WHERE id = _user_id FOR UPDATE;
  IF _p IS NULL THEN RETURN; END IF;
  IF _p.plan IN ('pro','business') AND _p.plan_expires_at IS NOT NULL AND _p.plan_expires_at < now() THEN
    UPDATE public.profiles SET plan = 'free', credits = 10, credits_reset_at = now(), plan_expires_at = NULL WHERE id = _user_id;
    RETURN;
  END IF;
  IF _p.credits_reset_at IS NULL OR _p.credits_reset_at < now() - interval '1 month' THEN
    UPDATE public.profiles SET
      credits = CASE _p.plan WHEN 'pro' THEN 200 WHEN 'business' THEN 600 ELSE 10 END,
      credits_reset_at = now()
    WHERE id = _user_id;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.refresh_my_credits()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN; END IF;
  PERFORM public.maybe_reset_credits(auth.uid());
END;
$$;
REVOKE ALL ON FUNCTION public.refresh_my_credits() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.refresh_my_credits() TO authenticated;