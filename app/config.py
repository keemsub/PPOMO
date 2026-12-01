"""설정값을 환경 변수(또는 .env 파일)에서 읽어옵니다.

API 키 같은 비밀값은 코드에 직접 쓰지 말고 .env 파일에 넣으세요.
.env 파일은 .gitignore에 들어 있어서 GitHub에 올라가지 않습니다.
"""

import re
from functools import lru_cache

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

DEFAULT_CONTACT_EMAIL = "keemsub@gmail.com"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    # OpenRouteService API 키. 비어 있으면 '데모 모드'(단순 원 모양)로 동작합니다.
    ors_api_key: str = ""

    # 걷는 속도(km/h). 데모 모드에서 범위를 계산할 때만 씁니다.
    walking_speed_kmh: float = 4.5

    # ---- 로그인과 저장 ----
    # 로그인 쿠키를 서명하는 비밀값. 배포할 땐 반드시 길고 무작위인 값으로 (Render가 자동 생성)
    secret_key: str = "dev-only-change-me"
    # https에서만 쿠키 전송 (배포 환경에서는 true)
    cookie_secure: bool = False
    # 데이터베이스 주소. 비우면 내 컴퓨터의 walkmodoro.db 파일(SQLite)을 써요.
    database_url: str = "sqlite:///./walkmodoro.db"

    # 구글 로그인 (Google Cloud Console → OAuth 클라이언트 ID)
    google_client_id: str = ""
    google_client_secret: str = ""

    # ---- 출시 ----
    # 문의 받을 이메일 (메뉴·후원·약관에 보여요). Render의 CONTACT_EMAIL로 바꿀 수 있어요
    contact_email: str = DEFAULT_CONTACT_EMAIL
    # 구글 플레이 앱(TWA) 연결용: 앱 패키지 이름과 서명 인증서 SHA-256 지문
    android_package: str = ""
    android_sha256: str = ""

    # ---- 웹사이트 운영 ----
    # 사이트 대표 주소 (예: https://ppomo.onrender.com). 비우면 접속한 주소를 써요.
    site_url: str = ""
    # 무료 방문 통계 GoatCounter의 코드 (https://코드.goatcounter.com). 비우면 통계를 안 모아요.
    goatcounter_code: str = ""
    # 구글 애널리틱스(GA4) 측정 ID (예: G-ABC123XYZ). 비우면 GA4 스크립트를 아예 안 불러요.
    ga_measurement_id: str = ""
    # 구글 서치 콘솔, 네이버 서치어드바이저 소유 확인용 HTML 태그의 content 값
    google_site_verification: str = ""
    naver_site_verification: str = ""

    # ---- 수익화 (상점과 광고) ----
    # 결제 방식: test = 돈이 안 나가는 테스트 결제 (기본값), toss = 토스페이먼츠 (나중에 연결)
    payment_provider: str = "test"
    # 토스페이먼츠 키 (개발자센터에서 무료로 받는 테스트 키부터). 비워 두면 test 결제를 써요.
    toss_client_key: str = ""
    toss_secret_key: str = ""
    # 광고 방식: mock = 진짜 광고 대신 '광고 자리' 화면 (기본값), adsense = 구글 광고 (나중에 연결)
    ad_provider: str = "mock"
    adsense_client: str = ""  # 예: ca-pub-1234567890 (구글 애드센스 승인 후)
    ad_daily_limit: int = 3  # 하루에 광고로 받을 수 있는 선물 수
    ad_seconds: int = 15  # 광고(자리)를 끝까지 봐야 하는 시간(초)

    # ---- 후원하기 (/support) ----
    # 사업자 등록 없이 받는 개인 송금 링크. 비우면 그 버튼이 안 보여요.
    # 카카오페이 송금코드 링크 (예: https://qr.kakaopay.com/Ej8abc123) — 기본으로 이걸 써요
    support_kakaopay: str = ""
    # 토스아이디 링크 (토스아이디 서비스가 끝나서, 예전에 만든 링크가 있을 때만)
    support_toss: str = ""
    # Ko-fi 페이지 (예: https://ko-fi.com/pomotrip 또는 이름만) — 해외 카드·PayPal
    support_kofi: str = ""
    # 후원 페이지 맨 위에 보일 한마디 (비우면 기본 문구)
    support_message: str = ""

    @field_validator("contact_email")
    @classmethod
    def _contact_email(cls, value: str) -> str:
        # Render에 빈 칸으로 넣어 둬도 기본 이메일이 보이게 해요
        return value.strip() or DEFAULT_CONTACT_EMAIL

    def ga_id(self) -> str:
        """올바른 모양(G-로 시작)일 때만 측정 ID를 돌려줘요. 잘못 넣으면 빈 값."""
        ga = self.ga_measurement_id.strip().upper()
        return ga if re.fullmatch(r"G-[A-Z0-9]{4,20}", ga) else ""

    def login_providers(self) -> list[str]:
        # local = 아이디·비밀번호 회원가입 (항상 켜져 있어요)
        providers = ["local"]
        if self.google_client_id and self.google_client_secret:
            providers.append("google")
        return providers


@lru_cache
def get_settings() -> Settings:
    return Settings()
