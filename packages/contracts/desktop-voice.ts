export type MicrophoneDevice = {id:string;label:string};
export type MicrophoneState = {
  conversationId:string|null;
  recording:boolean;
  status:string;
  devices:MicrophoneDevice[];
  draft:string|null;
};
