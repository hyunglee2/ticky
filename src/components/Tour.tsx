// First run only: two short tips, one over a Ticky and one over the corner logo, so a new user
// finds what can be clicked. Shown once; done for good when closed (or when the thing is tried).

interface Props {
  /** "pet": over a Ticky; "logo": over the corner logo */
  at: "pet" | "logo";
  /** e.g. "1/2"; left out when there is only one tip */
  step?: string;
  onNext: () => void;
  onSkip?: () => void;
}

export function Tip({ at, step, onNext, onSkip }: Props) {
  return (
    <div className={`tip tip-${at}`} role="dialog" aria-label="처음 쓰는 분께">
      {at === "pet" ? (
        <>
          <p className="tip-title">티키를 눌러 보세요</p>
          <ul>
            <li>마우스를 올리면 시세를 자세히 보여 줘요</li>
            <li><b>오른쪽 클릭</b>하면 꾸미기 · 괴롭히기 · 숨기기</li>
            <li>잡아서 던질 수도 있어요</li>
          </ul>
        </>
      ) : (
        <>
          <p className="tip-title">설정은 여기서</p>
          <ul>
            <li>로고를 누르면 <b>설정</b>, 출근 · 퇴근, 게임 메뉴가 나와요</li>
            <li>다른 모니터로 끌어다 놓으면 티키들이 이사해요</li>
          </ul>
        </>
      )}
      <div className="tip-foot">
        {step && <span className="tip-step">{step}</span>}
        {onSkip && <button type="button" className="tip-skip" onClick={onSkip}>그만 보기</button>}
        <button type="button" className="tip-next" onClick={onNext}>{at === "pet" && step ? "다음" : "알겠어요"}</button>
      </div>
    </div>
  );
}
