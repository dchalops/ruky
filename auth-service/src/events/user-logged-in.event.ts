export class UserLoggedInEvent {
  constructor(
    public readonly userId: string,
    public readonly ip: string,
    public readonly userAgent: string,
    public readonly at: Date,
  ) {}
}
