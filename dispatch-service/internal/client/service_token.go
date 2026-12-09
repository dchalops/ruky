package client

import (
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
)

// ServiceRole is the JWT role used for service-to-service calls.
const ServiceRole = "SERVICE"

// serviceTokenSource mints short-lived HS256 JWTs (shared JWT_ACCESS_SECRET)
// so dispatch-service can call pricing-service and location-service, whose
// /api/v1 routes sit behind JWTAuth. Tokens are cached until close to expiry.
type serviceTokenSource struct {
	secret []byte
	ttl    time.Duration

	mu      sync.Mutex
	token   string
	expires time.Time
}

func newServiceTokenSource(secret string) *serviceTokenSource {
	return &serviceTokenSource{secret: []byte(secret), ttl: 5 * time.Minute}
}

// Token returns a valid bearer token, or "" when no secret is configured.
func (s *serviceTokenSource) Token() (string, error) {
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
		"sub":  uuid.Nil.String(),
		"role": ServiceRole,
		"iss":  "dispatch-service",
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
