package client

import (
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
)

// ServiceRole is the JWT role used for service-to-service calls.
const ServiceRole = "SERVICE"

// ServiceName is the `sub` of booking-service's own service tokens.
const ServiceName = "booking-service"

// ServiceTokenSource mints short-lived HS256 JWTs {sub:"booking-service",
// role:"SERVICE"} signed with the shared JWT_ACCESS_SECRET, for calls made
// without a user context (event consumers, background jobs). Same pattern as
// dispatch-service/internal/client/service_token.go. Tokens are cached until
// close to expiry.
type ServiceTokenSource struct {
	secret []byte
	ttl    time.Duration

	mu      sync.Mutex
	token   string
	expires time.Time
}

func NewServiceTokenSource(secret string) *ServiceTokenSource {
	return &ServiceTokenSource{secret: []byte(secret), ttl: 5 * time.Minute}
}

// Token returns a valid bearer token, or "" when no secret is configured.
func (s *ServiceTokenSource) Token() (string, error) {
	if s == nil || len(s.secret) == 0 {
		return "", nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()

	now := time.Now()
	if s.token != "" && now.Add(30*time.Second).Before(s.expires) {
		return s.token, nil
	}

	exp := now.Add(s.ttl)
	claims := jwt.MapClaims{
		"sub":  ServiceName,
		"role": ServiceRole,
		"iss":  ServiceName,
		"iat":  now.Unix(),
		"exp":  exp.Unix(),
		"jti":  uuid.NewString(),
	}
	signed, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(s.secret)
	if err != nil {
		return "", err
	}
	s.token, s.expires = signed, exp
	return signed, nil
}
