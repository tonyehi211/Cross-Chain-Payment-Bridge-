;; Cross-Chain Payment Bridge with Atomic Swaps
;; Implements Hash Time-Locked Contracts (HTLCs) for trustless cross-chain payments

;; Constants
(define-constant contract-owner tx-sender)
(define-constant err-owner-only (err u100))
(define-constant err-not-found (err u101))
(define-constant err-already-exists (err u102))
(define-constant err-invalid-hash (err u103))
(define-constant err-expired (err u104))
(define-constant err-not-expired (err u105))
(define-constant err-invalid-secret (err u106))
(define-constant err-already-claimed (err u107))
(define-constant err-already-refunded (err u108))
(define-constant err-invalid-amount (err u109))
(define-constant err-invalid-deadline (err u110))
(define-constant err-unauthorized (err u111))

;; Swap status enum
(define-constant status-pending u1)
(define-constant status-claimed u2)
(define-constant status-refunded u3)

;; Data Variables
(define-data-var swap-counter uint u0)
(define-data-var platform-fee-percentage uint u25) ;; 0.25% = 25 basis points
(define-data-var total-fees-collected uint u0)

;; Data Maps
(define-map swaps
    { swap-id: uint }
    {
        initiator: principal,
        recipient: principal,
        amount: uint,
        hash-lock: (buff 32),
        deadline: uint,
        status: uint,
        target-chain: (string-ascii 20),
        target-address: (string-ascii 128),
        created-at: uint
    }
)

(define-map swap-secrets
    { swap-id: uint }
    { secret: (buff 32) }
)

(define-map user-swap-ids
    { user: principal }
    { swap-ids: (list 100 uint) }
)

(define-map hash-to-swap-id
    { hash-lock: (buff 32) }
    { swap-id: uint }
)

;; Read-only functions

(define-read-only (get-swap (swap-id uint))
    (map-get? swaps { swap-id: swap-id })
)

(define-read-only (get-swap-secret (swap-id uint))
    (map-get? swap-secrets { swap-id: swap-id })
)

(define-read-only (get-user-swaps (user principal))
    (default-to { swap-ids: (list) } (map-get? user-swap-ids { user: user }))
)

(define-read-only (get-swap-by-hash (hash-lock (buff 32)))
    (match (map-get? hash-to-swap-id { hash-lock: hash-lock })
        entry (get-swap (get swap-id entry))
        none
    )
)

(define-read-only (get-platform-fee (amount uint))
    (/ (* amount (var-get platform-fee-percentage)) u10000)
)

(define-read-only (get-total-fees-collected)
    (var-get total-fees-collected)
)

(define-read-only (verify-hash (secret (buff 32)) (hash-lock (buff 32)))
    (is-eq (sha256 secret) hash-lock)
)

(define-read-only (get-current-time)
    ;; Returns burn-block-height as proxy for time
    ;; In production, you'd use an oracle or stacks-block-height
    burn-block-height
)

;; Private functions

(define-private (add-swap-to-user (user principal) (swap-id uint))
    (let
        (
            (current-swaps (get swap-ids (get-user-swaps user)))
        )
        (map-set user-swap-ids
            { user: user }
            { swap-ids: (unwrap-panic (as-max-len? (append current-swaps swap-id) u100)) }
        )
    )
)

;; Public functions

;; Initialize a new atomic swap
(define-public (initiate-swap
    (recipient principal)
    (amount uint)
    (hash-lock (buff 32))
    (timelock-duration uint)
    (target-chain (string-ascii 20))
    (target-address (string-ascii 128)))
    (let
        (
            (swap-id (+ (var-get swap-counter) u1))
            (current-time (get-current-time))
            (deadline (+ current-time timelock-duration))
            (fee (get-platform-fee amount))
            (net-amount (- amount fee))
        )
        ;; Validations
        (asserts! (> amount u0) err-invalid-amount)
        (asserts! (> timelock-duration u0) err-invalid-deadline)
        (asserts! (is-none (map-get? hash-to-swap-id { hash-lock: hash-lock })) err-already-exists)
        
        ;; Transfer funds including fee
        (try! (stx-transfer? amount tx-sender (as-contract tx-sender)))
        
        ;; Update fee collection
        (var-set total-fees-collected (+ (var-get total-fees-collected) fee))
        
        ;; Create swap entry
        (map-set swaps
            { swap-id: swap-id }
            {
                initiator: tx-sender,
                recipient: recipient,
                amount: net-amount,
                hash-lock: hash-lock,
                deadline: deadline,
                status: status-pending,
                target-chain: target-chain,
                target-address: target-address,
                created-at: current-time
            }
        )
        
        ;; Map hash to swap-id for quick lookup
        (map-set hash-to-swap-id
            { hash-lock: hash-lock }
            { swap-id: swap-id }
        )
        
        ;; Add to user's swap list
        (add-swap-to-user tx-sender swap-id)
        (add-swap-to-user recipient swap-id)
        
        ;; Increment counter
        (var-set swap-counter swap-id)
        
        (ok swap-id)
    )
)

;; Claim a swap by revealing the secret
(define-public (claim-swap (swap-id uint) (secret (buff 32)))
    (let
        (
            (swap (unwrap! (get-swap swap-id) err-not-found))
            (current-time (get-current-time))
        )
        ;; Validations
        (asserts! (is-eq tx-sender (get recipient swap)) err-unauthorized)
        (asserts! (is-eq (get status swap) status-pending) err-already-claimed)
        (asserts! (< current-time (get deadline swap)) err-expired)
        (asserts! (verify-hash secret (get hash-lock swap)) err-invalid-secret)
        
        ;; Store the secret
        (map-set swap-secrets
            { swap-id: swap-id }
            { secret: secret }
        )
        
        ;; Update swap status
        (map-set swaps
            { swap-id: swap-id }
            (merge swap { status: status-claimed })
        )
        
        ;; Transfer funds to recipient
        (try! (as-contract (stx-transfer? (get amount swap) tx-sender (get recipient swap))))
        
        (ok true)
    )
)

;; Refund a swap after deadline expires
(define-public (refund-swap (swap-id uint))
    (let
        (
            (swap (unwrap! (get-swap swap-id) err-not-found))
            (current-time (get-current-time))
        )
        ;; Validations
        (asserts! (is-eq tx-sender (get initiator swap)) err-unauthorized)
        (asserts! (is-eq (get status swap) status-pending) err-already-refunded)
        (asserts! (>= current-time (get deadline swap)) err-not-expired)
        
        ;; Update swap status
        (map-set swaps
            { swap-id: swap-id }
            (merge swap { status: status-refunded })
        )
        
        ;; Refund to initiator
        (try! (as-contract (stx-transfer? (get amount swap) tx-sender (get initiator swap))))
        
        (ok true)
    )
)

;; Admin: Update platform fee (owner only)
(define-public (set-platform-fee (new-fee uint))
    (begin
        (asserts! (is-eq tx-sender contract-owner) err-owner-only)
        (asserts! (<= new-fee u500) err-invalid-amount) ;; Max 5%
        (var-set platform-fee-percentage new-fee)
        (ok true)
    )
)

;; Admin: Withdraw collected fees (owner only)
(define-public (withdraw-fees (amount uint))
    (begin
        (asserts! (is-eq tx-sender contract-owner) err-owner-only)
        (asserts! (<= amount (var-get total-fees-collected)) err-invalid-amount)
        (try! (as-contract (stx-transfer? amount tx-sender contract-owner)))
        (var-set total-fees-collected (- (var-get total-fees-collected) amount))
        (ok true)
    )
)

;; Emergency function: Cancel pending swap (only initiator, only if deadline passed)
(define-public (emergency-cancel (swap-id uint))
    (let
        (
            (swap (unwrap! (get-swap swap-id) err-not-found))
            (current-time (get-current-time))
        )
        (asserts! (is-eq tx-sender (get initiator swap)) err-unauthorized)
        (asserts! (is-eq (get status swap) status-pending) err-already-claimed)
        (asserts! (>= current-time (+ (get deadline swap) u144)) err-not-expired) ;; 1 day grace period
        
        (map-set swaps
            { swap-id: swap-id }
            (merge swap { status: status-refunded })
        )
        
        (try! (as-contract (stx-transfer? (get amount swap) tx-sender (get initiator swap))))
        (ok true)
    )
)

;; Initialize contract
(begin
    (var-set swap-counter u0)
)