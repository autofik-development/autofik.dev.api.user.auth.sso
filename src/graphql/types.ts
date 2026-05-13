import { ObjectType, Field, InputType, ArgsType } from "type-graphql";

@ObjectType()
export class User {
  @Field()
  id!: string;

  @Field()
  username!: string;

  @Field()
  email!: string;

  @Field({ nullable: true })
  firstName?: string;

  @Field({ nullable: true })
  lastName?: string;

  @Field()
  isActive!: boolean;

  @Field()
  dateJoined!: Date;
}

@ObjectType()
export class AuthToken {
  @Field()
  accessToken!: string;

  @Field({ nullable: true })
  refreshToken?: string;

  @Field()
  expiresIn!: number;

  @Field()
  tokenType!: string;
}

@ObjectType()
export class AuthResponse {
  @Field()
  success!: boolean;

  @Field({ nullable: true })
  user?: User;

  @Field({ nullable: true })
  token?: AuthToken;

  @Field({ nullable: true })
  message?: string;

  @Field({ nullable: true })
  error?: string;
}

@InputType()
export class RegisterInput {
  @Field()
  username!: string;

  @Field()
  email!: string;

  @Field()
  password!: string;

  @Field({ nullable: true })
  firstName?: string;

  @Field({ nullable: true })
  lastName?: string;
}

@InputType()
export class LoginInput {
  @Field()
  username!: string;

  @Field()
  password!: string;
}

@ObjectType()
export class UserInfoResponse {
  @Field()
  sub!: string;

  @Field()
  email!: string;

  @Field({ nullable: true })
  name?: string;

  @Field({ nullable: true })
  given_name?: string;

  @Field({ nullable: true })
  family_name?: string;

  @Field()
  email_verified!: boolean;
}
