Version: 1.0.0
Date: 05-08-2026
Feature:
  - setup config authentik implement openid
  - implement lifecycle token managment as access and refresh
  - request otp via telegram getway
  - implement call back url from authentik check idtoken
  - implement otp verification via otp telegram getway
  - implement setup vechile profile verify profile
  - implement refresh token for renew access token

Version: 1.0.1
Date: 09-08-2026
Feature:
  - implement SMS gateway for otp verification
  - check validation for phone number and send otp base on proivder
    - if phone number dont't have telegram send otp via SMS gateway
    - if phone number have telegram send otp via telegram gateway

Fixed:
  - fix update change enum for vehicle profile
  - update ci remove e2e test
  - update check condition for run evironment mode
    - check if node env is production and master dont't be expose api document
  - update node env for loading secret path for production key with kubernetes secret

Version: 1.0.2
Date: 21-08-2026

Fixed:
  - fix condition check otp provider using by phone number
  - notify user if don't have telegram route to using sms
  - modify resend otp by request 2 controller check by phone request
