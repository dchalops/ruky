export class UserRegisteredEvent {
  constructor(
    public readonly userId: string,
    public readonly role: string,
    public readonly phone: string,
    public readonly registeredAt: Date,
  ) {}
}
