/** Health Connect exists only on Android. The real one is in health-connect.android.ts. */
export type HealthConnectState = 'ready' | 'missing' | 'unsupported';
export const healthConnectState = async (): Promise<HealthConnectState> => 'unsupported';
export const connectHealthConnect = async (_modelId: string, _name: string): Promise<string> => { throw new Error('Health Connect works on Android phones.'); };
export const syncHealthConnect = async (): Promise<number> => 0;
export const forgetHealthConnect = async (): Promise<void> => {};
export const openHealthConnect = () => {};
