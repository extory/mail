export function mfaErrorText(code:string,ko:boolean) {
  const labels:Record<string,[string,string]>={
    invalid_code:['코드가 틀렸거나 만료되었습니다. 여러 번 실패했다면 처음부터 다시 시도해 주세요.','Invalid or expired code. After repeated failures, start again.'],
    invalid_challenge:['인증 요청이 만료되었습니다. 처음부터 다시 시도해 주세요.','Verification expired. Please start again.'],
    invalid_password:['현재 비밀번호가 올바르지 않습니다.','Your current password is incorrect.'],
    email_cooldown:['이메일을 다시 보내려면 30초 후에 시도해 주세요.','Please wait 30 seconds before sending another email.'],
    email_limit:['재발송 횟수를 초과했습니다. 처음부터 다시 시도해 주세요.','Resend limit reached. Please start again.'],
    email_failed:['인증 메일을 보내지 못했습니다. 다시 시도하거나 복구 코드를 사용하세요.','Email could not be sent. Retry or use a recovery code.'],
    mfa_start_failed:['인증을 시작하지 못했습니다. 잠시 후 다시 시도해 주세요.','Could not start verification. Please retry shortly.'],
    rate_limit:['시도 횟수가 많습니다. 15분 후 다시 시도해 주세요.','Too many attempts. Please retry in 15 minutes.'],
  };
  return labels[code]?.[ko?0:1]??(ko?'처리하지 못했습니다. 다시 로그인한 후 시도해 주세요.':'Could not complete the request. Please sign in again and retry.');
}
