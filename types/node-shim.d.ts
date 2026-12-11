// Minimal ambient declarations so `jsconfig.json` can check the backend
// without installing @types/node. Runtime behaviour is unchanged.
declare module 'node:*';
declare var process: any;
declare var Buffer: any;
