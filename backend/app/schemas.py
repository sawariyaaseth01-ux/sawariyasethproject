from typing import Literal, Optional
from pydantic import BaseModel, Field


class ClientLoginRequest(BaseModel):
    username: str = Field(..., min_length=1)
    password: str = Field(..., min_length=1)
    pin: Optional[str] = Field(default=None)
    source: str = "Web Portal"


class ClientPinLoginRequest(BaseModel):
    pin: str = Field(..., pattern=r"^\d{4}$")
    source: str = "Web Portal"


class ClientCompleteFirstSetupRequest(BaseModel):
    old_password: str = Field(..., min_length=1)
    new_password: str = Field(..., min_length=4)
    old_pin: str = Field(..., pattern=r"^\d{4}$")
    new_pin: str = Field(..., pattern=r"^\d{4}$")


class ClientPinUnlockRequest(BaseModel):
    pin: str = Field(..., pattern=r"^\d{4}$")
    source: str = "Web Portal"


class ClientChangePasswordRequest(BaseModel):
    new_password: str = Field(..., min_length=4)


class ClientChangePinRequest(BaseModel):
    current_pin: Optional[str] = None
    new_pin: str = Field(..., pattern=r"^\d{4}$")


class ClientProfileUpdateRequest(BaseModel):
    email: Optional[str] = None
    phone: Optional[str] = None
    password: Optional[str] = None
    pin: Optional[str] = None


class AdminLoginRequest(BaseModel):
    username: str = Field(..., min_length=1)
    password: str = Field(..., min_length=1)


class ClientCreateRequest(BaseModel):
    username: str = Field(..., min_length=2)
    password: str = Field(..., min_length=4)
    pin: str = Field(..., pattern=r"^\d{4}$")
    email: str = ""
    phone: str = ""
    referred_by: str = "Admin Direct"
    group_name: str = ""
    must_change_password: bool = True


class ClientUpdateRequest(BaseModel):
    username: Optional[str] = None
    email: Optional[str] = None
    phone: Optional[str] = None
    group_name: Optional[str] = None
    referred_by: Optional[str] = None


class AdminClientPasswordRequest(BaseModel):
    password: str = Field(..., min_length=4)


class AdminClientPinRequest(BaseModel):
    pin: str = Field(..., pattern=r"^\d{4}$")


class GroupCreateRequest(BaseModel):
    name: str = Field(..., min_length=2)
    holder_name: str = Field(..., min_length=2)
    mobile: str = ""
    email: str = ""


class SlabInput(BaseModel):
    id: Optional[str] = None
    label: Optional[str] = None
    min_qty: int = 1
    max_qty: int = 999999999
    range_text: str
    offset_value: float = 0.0


class ProductRatesUpdateRequest(BaseModel):
    base_buy_rate: float
    base_sell_rate: float


class ProductSuspendRequest(BaseModel):
    field: Literal["is_live", "buy_suspended", "sell_suspended", "stock_status"]
    selling_out_of_stock: Optional[bool] = None
    purchasing_out_of_stock: Optional[bool] = None


class ProductEditRequest(BaseModel):
    name: str
    base_buy_rate: float
    base_sell_rate: float
    is_live: Optional[bool] = None
    disclaimer: Optional[str] = None
    # The short line printed under the sell slabs. It was seeded from the
    # database and had no editor, so the admin could not clear or reword it.
    sell_note: Optional[str] = None
    buy_slabs: list[SlabInput] = []
    sell_slabs: list[SlabInput] = []


class ProductCreateRequest(BaseModel):
    name: str = Field(..., min_length=1)
    base_buy_rate: float
    base_sell_rate: float
    is_live: bool = True
    disclaimer: str = ""
    buy_slabs: list[SlabInput] = []
    sell_slabs: list[SlabInput] = []


class BuyOrderCreateRequest(BaseModel):
    product_id: str
    slab_id: str
    quantity: float = Field(..., gt=0)
    pickup_city: str = ""


class SellOrderCreateRequest(BaseModel):
    product_id: str = "aed"
    slab_id: str
    quantity: float = Field(..., gt=0)
    settlement_mode: str = "Cash in India"
    city: str = ""
    inr_token_details: str = ""
    # Payout destination when settlement_mode = "Bank / UPI Transfer"
    upi_details: str = ""
    account_holder_name: str = ""
    bank_account_number: str = ""
    confirm_bank_account_number: str = ""
    bank_ifsc: str = ""
    bank_name: str = ""
    bank_branch: str = ""
    # Free-text note the client adds with the "Cash in India" city request
    city_payout_note: str = ""


class DomesticTransferCreateRequest(BaseModel):
    from_city: str = Field(..., min_length=1)
    to_city: str = Field(..., min_length=1)
    amount_inr: float = 0.0
    weight_kg: str = ""


class SevenFieldToken(BaseModel):
    denomination: str = ""
    serial: str = Field(..., min_length=1)
    name: str = Field(..., min_length=1)
    mobile: str = ""
    city: str = ""
    amount: str = ""
    remark: str = ""


class AdminReplyOrderRequest(BaseModel):
    charges: str = ""
    admin_note: str = ""
    quick_ask_city: bool = False
    stage: str = ""
    # The payout city for an AED sell. The client states it, and the admin can
    # correct it here when quoting the charges for that city. Left out of the
    # request, the stored city is kept.
    city: str | None = None


class ClientCitySubmitRequest(BaseModel):
    india_payment_city: str = Field(..., min_length=1)
    client_city_note: str = ""


class TextMessageRequest(BaseModel):
    text: str = Field(..., min_length=1)
    stage: str = ""


class ChatPostRequest(BaseModel):
    text: str = Field(..., min_length=1)
    source: str = "Website"


class TokenPoolCreateRequest(BaseModel):
    denomination: str = "₹10 Note"
    serial_number: str = Field(..., min_length=1)
    holder_name: str = "Desk Holder"
    mobile: str = ""
    city: str = "Jaipur"
    amount: str = "Open / Match Order"
    remarks: str = ""


class FlyerCreateRequest(BaseModel):
    title: str = Field(..., min_length=1)
    target_channel: Literal["Both", "Website", "Mobile App"] = "Both"
    target_section: str = "All Sections"
    placement: Literal["Top Banner", "Bottom Banner"] = "Top Banner"
    message: str = Field(..., min_length=1)
    is_active: bool = True


class PolicyItem(BaseModel):
    title: str = ""
    text: str = Field(..., min_length=1)


class PoliciesUpdateRequest(BaseModel):
    terms_conditions: list[PolicyItem]
    wallet_safety: list[PolicyItem]


class BusinessHoursUpdateRequest(BaseModel):
    working_days: list[int]
    working_hours_start: str = Field(..., pattern=r"^\d{2}:\d{2}$")
    working_hours_end: str = Field(..., pattern=r"^\d{2}:\d{2}$")


class FaqSaveRequest(BaseModel):
    """One FAQ, in English and Hindi.

    Both languages are optional on their own so the admin can write the
    English first and add the Hindi later, but an entry with no question at
    all in either language is refused.
    """

    question_en: str = ""
    answer_en: str = ""
    question_hi: str = ""
    answer_hi: str = ""
    category: str = "General"
    sort_order: int = 1
    is_published: bool = True


class PushSubscribeRequest(BaseModel):
    """One browser, on one device, asking to be told about notifications.

    These three values come straight from the browser's own
    PushSubscription: the endpoint is the push service's address for this
    device, and the two keys are what the payload is encrypted to.
    """

    endpoint: str = Field(..., min_length=20)
    p256dh: str = Field(..., min_length=10)
    auth: str = Field(..., min_length=4)
    user_agent: str = ""


class PushUnsubscribeRequest(BaseModel):
    endpoint: str = Field(..., min_length=20)
