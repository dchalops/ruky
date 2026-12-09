package client

import "context"

type authHeaderKey struct{}

// WithAuthorization stores the caller's Authorization header in ctx so that
// downstream service calls made on the user's behalf can forward it (the
// other services validate the same JWT).
func WithAuthorization(ctx context.Context, header string) context.Context {
	if header == "" {
		return ctx
	}
	return context.WithValue(ctx, authHeaderKey{}, header)
}

func authorizationFrom(ctx context.Context) string {
	v, _ := ctx.Value(authHeaderKey{}).(string)
	return v
}
