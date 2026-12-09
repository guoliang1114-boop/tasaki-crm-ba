import type { SignatureData } from '@wecom/jssdk';
import { crm, CrmError } from './crm';

type WecomConfiguration = {
  corpId: string;
  agentId: number;
  config: SignatureData;
  agentConfig: SignatureData;
};

export const inWecom = /wxwork/i.test(navigator.userAgent);

export async function openCustomerChat(signal: AbortSignal): Promise<boolean> {
  const sdk = await import('@wecom/jssdk');
  const page = window.location.href.split('#', 1)[0];
  const config = await crm<WecomConfiguration>('wecom/sdk-signature/', signal, { url: page });
  if (signal.aborted) return false;

  const getSignature = (url: string) => url === page
    ? Promise.resolve(config)
    : crm<WecomConfiguration>('wecom/sdk-signature/', signal, { url });
  sdk.register({
    corpId: config.corpId,
    agentId: config.agentId,
    jsApiList: ['selectExternalContact', 'openEnterpriseChat'],
    getConfigSignature: async (url) => (await getSignature(url)).config,
    getAgentConfigSignature: async (url) => (await getSignature(url)).agentConfig,
  });

  const { userIds } = await sdk.selectExternalContact();
  if (signal.aborted || !userIds?.length) return false;
  if (userIds.length !== 1) throw new CrmError(400, 'wecom_choose_one');

  await sdk.openEnterpriseChat({ externalUserIds: [userIds[0]] });
  return true;
}

export function wecomChatError(error: unknown): string {
  if (error instanceof CrmError) {
    if (error.code === 'wecom_choose_one') return '请在企微中只选择一位客户。';
    if (error.code === 'wecom_unconfigured') return '客户联系尚未开通，请联系管理员配置企微应用。';
    if (error.code === 'wecom_invalid_page') return '请从企微工作台打开已配置的应用主页。';
    if (error.code === 'wecom_unavailable') return '无法连接企微客户联系，请联系管理员检查应用权限和可信 IP。';
    return error.message;
  }
  const sdkMessage = typeof error === 'object' && error !== null && 'errMsg' in error ? String(error.errMsg) : '';
  if (/cancel/i.test(sdkMessage)) return '';
  return '未能打开企微会话。请确认客户已添加，并且应用已开通客户联系权限。';
}
