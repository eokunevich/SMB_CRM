from fastapi import HTTPException, Security, Depends
from fastapi.security import APIKeyHeader

api_key_header = APIKeyHeader(name="Authorization", auto_error=False)

# Dummy role setup for testing RBAC
USER_ROLES = {
    "admin-token": {"role": "admin", "permissions": ["finance.read", "marketing.read", "crm.read", "support.read", "projects.read", "admin.read", "admin.write"]},
    "sales-token": {"role": "sales", "permissions": ["crm.read", "marketing.read"]},
    "finance-token": {"role": "finance", "permissions": ["finance.read", "projects.read"]},
}

def get_current_user_permissions(token: str = Security(api_key_header)):
    if not token or token not in USER_ROLES:
        # Default to admin for easier local testing without tokens
        return USER_ROLES["admin-token"]["permissions"]
    return USER_ROLES[token]["permissions"]

def has_permission(required_permission: str):
    def permission_checker(permissions: list = Depends(get_current_user_permissions)):
        if required_permission not in permissions:
            raise HTTPException(status_code=403, detail="Not enough permissions")
        return True
    return permission_checker
