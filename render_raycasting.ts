//% shim=pxt::updateScreen 67 67
function updateScreen(img: Image) { }

enum ViewMode {
    //% block="TileMap Mode"
    tilemapView,
    //% block="Raycasting Mode"
    raycastingView,
}

namespace Render {
    const SH = screen.height, SHHalf = SH / 2
    const SW = screen.width, SWHalf = SW / 2
    const fpx = 8
    const fpx_scale = 2 ** fpx
    function tofpx(n: number) { return (n * fpx_scale) | 0 }
    const one = 1 << fpx
    const one2 = 1 << (fpx + fpx)
    const FPX_MAX = (1 << fpx) - 1

    class MotionSet1D {
        p: number
        v: number = 0
        a: number = 0
        constructor(public offset: number) {
            this.p = offset
        }
    }

    export const defaultFov = SW / SH / 2  //Wall just fill screen height when standing 1 tile away

    export class RayCastingRender {
        private tempScreen: Image = image.create(SW, SH)

        velocityAngle: number = 2
        velocity: number = 3
        protected _viewMode = ViewMode.raycastingView
        protected dirXFpx: number
        protected dirYFpx: number
        protected planeX: number
        protected planeY: number
        protected _angle: number
        protected _fov: number
        protected _wallZScale: number = 1
        cameraSway = 0
        protected isWalking = false
        protected cameraOffsetX = 0
        protected cameraOffsetZ_fpx = 0

        //sprites & accessories
        sprSelf: Sprite
        sprites: Sprite[] = []
        spriteBillboard: boolean[] = []
        spriteFixedAngle: number[] = []
        spriteSolid: boolean[] = []
        spriteCollisionWidth: number[] = []
        spriteCollisionHeight: number[] = []
        sprites2D: Sprite[] = []
        spriteParticles: particles.ParticleSource[] = []
        spriteLikes: SpriteLike[] = []
        spriteAnimations: Animations[] = []
        protected spriteMotionZ: MotionSet1D[] = []
        protected sayRederers: sprites.BaseSpriteSayRenderer[] = []
        protected sayEndTimes: number[] = []

        //reference
        protected tilemapScaleSize = 1 << TileScale.Sixteen
        map: tiles.TileMapData
        bg: Image
        textures: Image[]
        ceilingTextures: Image[]
        protected oldRender: scene.Renderable
        protected myRender: scene.Renderable
        protected _ceilingMap: tiles.TileMapData

        //render
        protected wallHeightInView: number
        protected wallWidthInView: number
        protected dist: number[] = []
        protected tilemapRows: number
        protected tilemapCols: number

        //render perf const
        cameraRangeAngle: number
        viewZPos: number
        selfXFpx: number
        selfYFpx: number

        //for drawing sprites
        protected invDet: number //required for correct matrix multiplication
        camera: scene.Camera
        tempSprite: Sprite = sprites.create(img`0`)
        protected transformX: number[] = []
        protected transformY: number[] = []
        protected angleSelfToSpr: number[] = []

        onSpriteDirectionUpdateHandler: (spr: Sprite, dir: number) => void

        get xFpx(): number {
            return Fx.add(this.sprSelf._x, Fx.div(this.sprSelf._width, Fx.twoFx8)) as any as number / this.tilemapScaleSize
        }

        // set xFpx(v: number) {
        //     this.sprSelf._x = v * this.tilemapScaleSize as any as Fx8
        // }

        get yFpx(): number {
            return Fx.add(this.sprSelf._y, Fx.div(this.sprSelf._height, Fx.twoFx8)) as any as number / this.tilemapScaleSize
        }

        // set yFpx(v: number) {
        //     this.sprSelf._y = v * this.tilemapScaleSize as any as Fx8
        // }

        get dirX(): number {
            return this.dirXFpx / fpx_scale
        }

        get dirY(): number {
            return this.dirYFpx / fpx_scale
        }

        set dirX(v: number) {
            this.dirXFpx = v * fpx_scale
        }

        set dirY(v: number) {
            this.dirYFpx = v * fpx_scale
        }

        sprXFx8(spr: Sprite) {
            return Fx.add(spr._x, Fx.div(spr._width, Fx.twoFx8)) as any as number / this.tilemapScaleSize
        }

        sprYFx8(spr: Sprite) {
            return Fx.add(spr._y, Fx.div(spr._height, Fx.twoFx8)) as any as number / this.tilemapScaleSize
        }

        get fov(): number {
            return this._fov
        }

        set fov(fov: number) {
            this._fov = fov
            this.wallHeightInView = (SW << (fpx - 1)) / this._fov
            this.wallWidthInView = this.wallHeightInView >> fpx // not fpx  // wallSize / this.fov * 4 / 3 * 2
            this.cameraRangeAngle = Math.atan(this.fov) + .1 //tolerance for spr center just out of camera

            this.setVectors()
        }

        get viewAngle(): number {
            return this._angle
        }
        set viewAngle(angle: number) {
            this._angle = angle
            this.setVectors()
            this.updateSelfImage()
        }

        get wallZScale(): number {
            return this._wallZScale
        }
        set wallZScale(v: number) {
            this._wallZScale = v
        }

        get ceilingMap(): tiles.TileMapData {
            return this._ceilingMap
        }
        set ceilingMap(ceilingMap: tiles.TileMapData) {
            this._ceilingMap = ceilingMap
        }

        getMotionZ(spr: Sprite, offsetZ: number = 0) {
            let motionZ = this.spriteMotionZ[spr.id]
            if (!motionZ) {
                motionZ = new MotionSet1D(tofpx(offsetZ))
                this.spriteMotionZ[spr.id] = motionZ
            }
            return motionZ
        }

        getZOffset(spr: Sprite) {
            return this.getMotionZ(spr).offset / fpx_scale
        }

        setZOffset(spr: Sprite, offsetZ: number, duration: number = 500) {
            const motionZ = this.getMotionZ(spr, offsetZ)

            motionZ.offset = tofpx(offsetZ)
            if (motionZ.p != motionZ.offset) {
                if (duration === 0)
                    motionZ.p = motionZ.offset
                else if (motionZ.v == 0)
                    this.move(spr, (motionZ.offset - motionZ.p) / fpx_scale * 1000 / duration, 0)
            }
        }

        getMotionZPosition(spr: Sprite) {
            return this.getMotionZ(spr).p / fpx_scale
        }

        //todo, use ZHeight(set from sprite.Height when takeover, then sprite.Height will be replace with width)
        isOverlapZ(sprite1: Sprite, sprite2: Sprite): boolean {
            const p1 = this.getMotionZPosition(sprite1)
            const p2 = this.getMotionZPosition(sprite2)
            if (p1 < p2) {
                if (p1 + sprite1.height > p2) return true
            } else {
                if (p2 + sprite2.height > p1) return true
            }
            return false
        }

        move(spr: Sprite, v: number, a: number) {
            const motionZ = this.getMotionZ(spr)

            motionZ.v = tofpx(v)
            motionZ.a = tofpx(a)
        }

        jump(spr: Sprite, v: number, a: number) {
            const motionZ = this.getMotionZ(spr)
            if (motionZ.p != motionZ.offset)
                return

            motionZ.v = tofpx(v)
            motionZ.a = tofpx(a)
        }

        jumpWithHeightAndDuration(spr: Sprite, height: number, duration: number) {
            const motionZ = this.getMotionZ(spr)
            if (motionZ.p != motionZ.offset)
                return

            // height= -v*v/a/2
            // duration = -v/a*2 *1000
            const v = height * 4000 / duration
            const a = -v * 2000 / duration
            motionZ.v = tofpx(v)
            motionZ.a = tofpx(a)
        }

        get viewMode(): ViewMode {
            return this._viewMode
        }

        set viewMode(v: ViewMode) {
            this._viewMode = v
        }

        updateViewZPos() {
            this.viewZPos = this.spriteMotionZ[this.sprSelf.id].p + (this.sprSelf._height as any as number) - (2 << fpx)
        }

        takeoverSceneSprites() {
            const sc_allSprites = game.currentScene().allSprites
            for (let i = 0; i < sc_allSprites.length;) {
                const spr = sc_allSprites[i]
                if (spr instanceof Sprite) {
                    const sprList = (spr.flags & sprites.Flag.RelativeToCamera) ? this.sprites2D : this.sprites
                    if (sprList.indexOf(spr) < 0) {
                        sprList.push(spr as Sprite)
                        this.getMotionZ(spr, 0)
                        spr.onDestroyed(() => {
                            this.sprites.removeElement(spr as Sprite)   //can be in one of 2 lists
                            this.sprites2D.removeElement(spr as Sprite) //can be in one of 2 lists
                            const sayRenderer = this.sayRederers[spr.id]
                            if (sayRenderer) {
                                this.sayRederers.removeElement(sayRenderer)
                                sayRenderer.destroy()
                            }
                        })
                    }
                } else if (spr instanceof particles.ParticleSource) {
                    const particle = (spr as particles.ParticleSource)
                    if (this.spriteParticles.indexOf(particle) < 0) {
                        this.spriteParticles[(particle.anchor as Sprite).id] = particle
                        particle.anchor = this.tempSprite
                    }
                } else {
                    if (this.spriteLikes.indexOf(spr) < 0)
                        this.spriteLikes.push(spr)
                }
                sc_allSprites.removeElement(spr)
            }
            this.sprites.forEach((spr) => {
                if (spr)
                    this.takeoverSayRenderOfSprite(spr)
            })
        }
        takeoverSayRenderOfSprite(sprite: Sprite) {
            const sprite_as_any = (sprite as any)
            if (sprite_as_any.sayRenderer) {
                this.sayRederers[sprite.id] = sprite_as_any.sayRenderer
                this.sayEndTimes[sprite.id] = sprite_as_any.sayEndTime;
                sprite_as_any.sayRenderer = undefined
                sprite_as_any.sayEndTime = undefined
            }
        }

        tilemapLoaded() {
            const sc = game.currentScene()
            this.map = sc.tileMap.data
            this.textures = sc.tileMap.data.getTileset()
            this.tilemapScaleSize = 1 << sc.tileMap.data.scale
            this.oldRender = sc.tileMap.renderable
            this.spriteLikes.removeElement(this.oldRender)
            sc.allSprites.removeElement(this.oldRender)

            let frameCallback_update = sc.eventContext.registerFrameHandler(scene.PRE_RENDER_UPDATE_PRIORITY + 1, () => {
                const dt = sc.eventContext.deltaTime;
                // sc.camera.update();  // already did in scene
                for (const s of this.sprites)
                    s.__update(sc.camera, dt);
                this.sprSelf.__update(sc.camera, dt)
            })

            let frameCallback_draw = sc.eventContext.registerFrameHandler(scene.RENDER_SPRITES_PRIORITY + 1, () => {
                if (this._viewMode == ViewMode.tilemapView) {
                    // screen.drawImage(sc.background.image, 0, 0)
                    this.oldRender.__drawCore(sc.camera)
                    this.sprites.forEach(spr => spr.__draw(sc.camera))
                    this.sprSelf.__draw(sc.camera)
                } else {
                    //   this.tempScreen.drawImage(sc.background.image, 0, 0)
                    //debug
                    // const ms=control.micros()
                    this.render()
                    // info.setScore(control.micros()-ms)
                    screen.fill(0)
                }
                this.sprites2D.forEach(spr => spr.__draw(sc.camera))
                this.spriteLikes.forEach(spr => spr.__draw(sc.camera))
                if (this._viewMode == ViewMode.raycastingView)
                    this.tempScreen.drawTransparentImage(screen, 0, 0)
            })

            sc.tileMap.addEventListener(tiles.TileMapEvent.Unloaded, data => {
                sc.eventContext.unregisterFrameHandler(frameCallback_update)
                sc.eventContext.unregisterFrameHandler(frameCallback_draw)
            })

            // this.myRender = scene.createRenderable(
            //     scene.TILE_MAP_Z,
            //     (t, c) => this.trace(t, c)
            // )
            this.getTilemapDimensions()
        }

        constructor() {
            this._angle = 0
            this.fov = defaultFov
            this.camera = new scene.Camera()

            const sc = game.currentScene()
            if (!sc.tileMap) {
                sc.tileMap = new tiles.TileMap();
            } else {
                this.tilemapLoaded()
            }
            game.currentScene().tileMap.addEventListener(tiles.TileMapEvent.Loaded, data => this.tilemapLoaded())

            //self sprite
            this.sprSelf = sprites.create(image.create(this.tilemapScaleSize >> 1, this.tilemapScaleSize >> 1), SpriteKind.Player)
            this.takeoverSceneSprites()
            this.sprites.removeElement(this.sprSelf)
            this.updateViewZPos()
            scene.cameraFollowSprite(this.sprSelf)
            this.updateSelfImage()

            game.onUpdate(function () {
                this.updateControls()
            })

            game.onUpdateInterval(400, () => {
                for (let i = 0; i < this.sprites.length;) {
                    const spr = this.sprites[i]
                    if (spr.flags & sprites.Flag.RelativeToCamera) {
                        this.sprites.removeElement(spr)
                        this.sprites2D.push(spr)
                    } else { i++ }
                }
                for (let i = 0; i < this.sprites2D.length;) {
                    const spr = this.sprites2D[i]
                    if (!(spr.flags & sprites.Flag.RelativeToCamera)) {
                        this.sprites2D.removeElement(spr)
                        this.sprites.push(spr)
                    } else { i++ }
                }
                this.takeoverSceneSprites() // in case some one new
            })


            game.onUpdateInterval(25, () => {
                if (this.cameraSway && this.isWalking) {
                    this.cameraOffsetX = (Math.sin(control.millis() / 150) * this.cameraSway * 3) | 0
                    this.cameraOffsetZ_fpx = tofpx(Math.cos(control.millis() / 75) * this.cameraSway) | 0
                }
            });
            control.__screen.setupUpdate(() => {
                if (this.viewMode == ViewMode.raycastingView)
                    updateScreen(this.tempScreen)
                else
                    updateScreen(screen)
            })

            game.addScenePushHandler((oldScene) => {
                control.__screen.setupUpdate(() => { updateScreen(screen) })
            })
            game.addScenePopHandler((oldScene) => {
                control.__screen.setupUpdate(() => {
                    if (this.viewMode == ViewMode.raycastingView)
                        updateScreen(this.tempScreen)
                    else
                        updateScreen(screen)
                })
            })
        }

        private getTilemapDimensions(): void {
            let tm = game.currentScene().tileMap;

            this.tilemapCols = tm.areaWidth() >> tm.scale;
            this.tilemapRows = tm.areaHeight() >> tm.scale;
        }

        private setVectors() {
            const sin = Math.sin(this._angle)
            const cos = Math.cos(this._angle)
            this.dirXFpx = tofpx(cos)
            this.dirYFpx = tofpx(sin)
            this.planeX = tofpx(sin * this._fov)
            this.planeY = tofpx(cos * -this._fov)
        }
public getTargetTile(maxDistance: number = 4): tiles.Location {
    const rayDirX = this.dirXFpx
    const rayDirY = this.dirYFpx

    const posX = this.xFpx
    const posY = this.yFpx

    let mapX = posX >> fpx
    let mapY = posY >> fpx

    let sideDistX = 0
    let sideDistY = 0

    const deltaDistX = rayDirX == 0 ? 2147483647 : Math.abs(Math.idiv(one2, rayDirX))
    const deltaDistY = rayDirY == 0 ? 2147483647 : Math.abs(Math.idiv(one2, rayDirY))

    let stepX = rayDirX < 0 ? -1 : 1
    let stepY = rayDirY < 0 ? -1 : 1

    if (rayDirX < 0) {
        sideDistX = ((posX - (mapX << fpx)) * deltaDistX) >> fpx
    } else {
        sideDistX = (((mapX << fpx) + one - posX) * deltaDistX) >> fpx
    }

    if (rayDirY < 0) {
        sideDistY = ((posY - (mapY << fpx)) * deltaDistY) >> fpx
    } else {
        sideDistY = (((mapY << fpx) + one - posY) * deltaDistY) >> fpx
    }

    const maxDist = maxDistance * one

    while (true) {
        if (sideDistX < sideDistY) {
            if (sideDistX > maxDist) return null
            sideDistX += deltaDistX
            mapX += stepX
        } else {
            if (sideDistY > maxDist) return null
            sideDistY += deltaDistY
            mapY += stepY
        }

        if (this.map.isOutsideMap(mapX, mapY)) return null

        if (this.map.isWall(mapX, mapY)) {
            return tiles.getTileLocation(mapX, mapY)
        }
    }
}
        //todo, pre-drawn dirctional image
        public updateSelfImage() {
            const img = this.sprSelf.image
            img.fill(6)
            const arrowLength = img.width / 2
            img.drawLine(arrowLength, arrowLength, arrowLength + this.dirX * arrowLength, arrowLength + this.dirY * arrowLength, 2)
            img.fillRect(arrowLength - 1, arrowLength - 1, 2, 2, 2)
        }
        
private collidesWithSolidSprites(x: number, y: number): boolean {
    for (const spr of this.sprites) {
        if (!this.spriteSolid[spr.id]) continue

        const sx = this.sprXFx8(spr)
        const sy = this.sprYFx8(spr)

        const collisionWidth = this.spriteCollisionWidth[spr.id] !== undefined
            ? this.spriteCollisionWidth[spr.id]
            : spr.width

        const collisionHeight = this.spriteCollisionHeight[spr.id] !== undefined
            ? this.spriteCollisionHeight[spr.id]
            : spr.height

        const halfW = collisionWidth / this.tilemapScaleSize / 2 * fpx_scale
        const halfH = collisionHeight / this.tilemapScaleSize / 2 * fpx_scale

        const playerHalfW = this.sprSelf.width / this.tilemapScaleSize / 2 * fpx_scale
        const playerHalfH = this.sprSelf.height / this.tilemapScaleSize / 2 * fpx_scale

        if (this.spriteBillboard[spr.id] === false) {
    const ang = this.spriteFixedAngle[spr.id] || 0
    const c = Math.cos(ang)
    const s = Math.sin(ang)
    const ox = x - sx
    const oy = y - sy
    const along = ox * c + oy * s
    const perp = 0 - ox * s + oy * c
    const extAlong = playerHalfW * Math.abs(c) + playerHalfH * Math.abs(s)
    const extPerp = playerHalfW * Math.abs(s) + playerHalfH * Math.abs(c)
    if (Math.abs(along) < halfH + extAlong && Math.abs(perp) < halfW + extPerp) {
        return true
    }
} else if (
    Math.abs(x - sx) < halfW + playerHalfW &&
    Math.abs(y - sy) < halfH + playerHalfH
) {
    return true
}
    }

    return false
}

        updateControls() {
            if (this.velocityAngle !== 0) {
                const dx = controller.dx(this.velocityAngle)
                if (dx) {
                    this.viewAngle += dx
                }
            }
            if (this.velocity !== 0) {
                this.isWalking = true
                const dy = controller.dy(this.velocity)
                if (dy) {
                    
const currentX = this.xFpx
const currentY = this.yFpx

const nx = currentX - Math.round(this.dirXFpx * dy)
const ny = currentY - Math.round(this.dirYFpx * dy)

let finalX = nx
let finalY = ny

if (this.collidesWithSolidSprites(finalX, currentY)) {
    finalX = currentX
}

if (this.collidesWithSolidSprites(finalX, finalY)) {
    finalY = currentY
}

this.sprSelf.setPosition(
    finalX * this.tilemapScaleSize / fpx_scale,
    finalY * this.tilemapScaleSize / fpx_scale
)

                } else {
                    this.isWalking = false
                }
            }

            for (const spr of this.sprites) {
                this.updateMotionZ(spr)
            }
            this.updateMotionZ(this.sprSelf)
        }

        updateMotionZ(spr: Sprite) {
            const dt = game.eventContext().deltaTime
            const motionZ = this.spriteMotionZ[spr.id]
            //if (!motionZ) continue

            if (motionZ.v != 0 || motionZ.p != motionZ.offset) {
                motionZ.v += motionZ.a * dt, motionZ.p += motionZ.v * dt
                //landing
                if ((motionZ.a >= 0 && motionZ.v > 0 && motionZ.p > motionZ.offset) ||
                    (motionZ.a <= 0 && motionZ.v < 0 && motionZ.p < motionZ.offset)) { motionZ.p = motionZ.offset, motionZ.v = 0 }
                if (spr === this.sprSelf)
                    this.updateViewZPos()
            }

        }


        blitRowBreak(screenX: number, screenUp: number, screenDown: number, source: Image, sourceX: number, sourceYBreak: number) {

            let stepY = (sourceYBreak) / (SHHalf - screenUp)
            let sourceY = sourceYBreak - stepY
            let y = SHHalf - 1
            if (screenUp < 0)
                screenUp = 0
            while (y >= Math.ceil(screenUp) - 1) {
                if (sourceY < 0)
                    sourceY = 0
                const c = source.getPixel(sourceX, sourceY)
                this.tempScreen.setPixel(screenX, y, c)
                y--
                sourceY -= stepY
            }
            // from screen half  going down
            stepY = (source.height - sourceYBreak) / (screenDown - SHHalf)
            sourceY = sourceYBreak
            y = SHHalf
            if (screenDown > SH)
                screenDown = SH
            while (y < Math.round(screenDown)) {
                const c = source.getPixel(sourceX, sourceY)
                this.tempScreen.setPixel(screenX, y, c)
                y++
                sourceY += stepY
            }

        }

        render() {
            // based on https://lodev.org/cgtutor/raycasting.html
            this.selfXFpx = this.xFpx
            this.selfYFpx = this.yFpx

            let drawStart = 0
            let drawHeight = 0
            let lastDist = -1, lastTexX = -1, lastMapX = -1, lastMapY = -1
            this.viewZPos = this.spriteMotionZ[this.sprSelf.id].p + (this.sprSelf._height as any as number) - (2 << fpx) + this.cameraOffsetZ_fpx
            let cameraRangeAngle = Math.atan(this.fov) + .1 //tolerance for spr center just out of camera
            //debug
            // const ms=control.millis()

            const tex = this.textures[1]
            let rayDirX0 = this.dirXFpx / fpx_scale + (this.planeX / fpx_scale)
            let rayDirY0 = this.dirYFpx / fpx_scale + (this.planeY / fpx_scale)
            let rayDirX1 = this.dirXFpx / fpx_scale - (this.planeX / fpx_scale)
            let rayDirY1 = this.dirYFpx / fpx_scale - (this.planeY / fpx_scale)
            let fmapX = this.selfXFpx / fpx_scale
            let fmapY = this.selfYFpx / fpx_scale

            const sc = game.currentScene()
            // background
            const speed = 2 // 2: normal speed
            let backgroundOffset = (this._angle / Math.PI * speed) % 1  // range -1..1
            if (backgroundOffset < 0) backgroundOffset++  // range 0..1
            backgroundOffset *= SW    // range 0..screenwidth
            
// SKY
for (let y = 0; y < SHHalf; y++) {
    for (let x = 0; x < SW; x++) {
        let backX = (backgroundOffset + x) % SW
        let c = sc.background.image.getPixel(backX, y)
        this.tempScreen.setPixel(x, y, c)
    }
}


            //floor
            for (let y = SHHalf + 1; y < SH; y++) {
                let p = y - SHHalf;
                let posZ = SH * this.viewZPos / this.tilemapScaleSize / fpx_scale;
                let rowDistance = posZ / p;
                let floorStepX = rowDistance * (rayDirX1 - rayDirX0) / SW;
                let floorStepY = rowDistance * (rayDirY1 - rayDirY0) / SW;

                let floorX = fmapX + rowDistance * rayDirX0;
                let floorY = fmapY + rowDistance * rayDirY0;
                for (let x = 0; x < SW; x++) {
                    let cellX = Math.floor(floorX);
                    let cellY = Math.floor(floorY);
                    let tx = (16 * (floorX - cellX)) & 15;
                    let ty = (16 * (floorY - cellY)) & 15;

                    let mapX = Math.floor(floorX);
                    if (mapX < 0) mapX = (mapX % this.tilemapCols + this.tilemapCols) % this.tilemapCols;
                    else mapX = mapX % this.tilemapCols;

                    let mapY = Math.floor(floorY);
                    if (mapY < 0) mapY = (mapY % this.tilemapRows + this.tilemapRows) % this.tilemapRows;
                    else mapY = mapY % this.tilemapRows;

                    let tileType = this.map.getTile(mapX, mapY);
                    let floorTex = this.textures[tileType];
                    floorX += floorStepX;
                    floorY += floorStepY;
                    let c = floorTex.getPixel(tx, ty);
                    this.tempScreen.setPixel(x, y, c);
                }
            }

            // Ceiling
            if (this.ceilingMap) {
                for (let y = 0; y < SHHalf; y++) {
                    let p = y;
                    // let posZ = SH * this.viewZPos / this.tilemapScaleSize / fpx_scale;
                    let posZ = SH * this.viewZPos / this.tilemapScaleSize / fpx_scale;
                    posZ = 125 * this._wallZScale - posZ
                    let rowDistance = posZ / (SHHalf - p);
                    let ceilingStepX = rowDistance * (rayDirX1 - rayDirX0) / SW;
                    let ceilingStepY = rowDistance * (rayDirY1 - rayDirY0) / SW;

                    let ceilingX = fmapX + rowDistance * rayDirX0;
                    let ceilingY = fmapY + rowDistance * rayDirY0;

                    for (let x = 0; x < SW; x++) {
                        let cellX = Math.floor(ceilingX);
                        let cellY = Math.floor(ceilingY);

                        // cellY = (cellY + this.tilemapRows / 2) % this.tilemapRows;

                        let tx = (16 * (ceilingX - cellX)) & 15;
                        let ty = (16 * (ceilingY - cellY)) & 15;

                        
let tileType = this.ceilingMap.getTile(cellX, cellY);

if (tileType != 0) {
    let ceilingTex = this.ceilingTextures[tileType];
    let c = ceilingTex.getPixel(tx, ty);
    this.tempScreen.setPixel(x, y, c);
} else {
    let backX = (backgroundOffset + x) % SW;
    let c = sc.background.image.getPixel(backX, y);
    this.tempScreen.setPixel(x, y, c);
}

ceilingX += ceilingStepX;
ceilingY += ceilingStepY;

                    }
                }
            }

            // walls

            for (let x = 0; x < SW; x++) {
                const cameraX: number = one - Math.idiv(((x + this.cameraOffsetX) << fpx) << 1, SW)
                let rayDirX = this.dirXFpx + (this.planeX * cameraX >> fpx)
                let rayDirY = this.dirYFpx + (this.planeY * cameraX >> fpx)

                // avoid division by zero
                if (rayDirX == 0) rayDirX = 1
                if (rayDirY == 0) rayDirY = 1

                let mapX = this.selfXFpx >> fpx
                let mapY = this.selfYFpx >> fpx

                // length of ray from current position to next x or y-side
                let sideDistX = 0, sideDistY = 0

                // length of ray from one x or y-side to next x or y-side
                const deltaDistX = Math.abs(Math.idiv(one2, rayDirX));
                const deltaDistY = Math.abs(Math.idiv(one2, rayDirY));

                let mapStepX = 0, mapStepY = 0

                let sideWallHit = false;

                //calculate step and initial sideDist
                if (rayDirX < 0) {
                    mapStepX = -1;
                    sideDistX = ((this.selfXFpx - (mapX << fpx)) * deltaDistX) >> fpx;
                } else {
                    mapStepX = 1;
                    sideDistX = (((mapX << fpx) + one - this.selfXFpx) * deltaDistX) >> fpx;
                }
                if (rayDirY < 0) {
                    mapStepY = -1;
                    sideDistY = ((this.selfYFpx - (mapY << fpx)) * deltaDistY) >> fpx;
                } else {
                    mapStepY = 1;
                    sideDistY = (((mapY << fpx) + one - this.selfYFpx) * deltaDistY) >> fpx;
                }

                let color = 0

                while (true) {
                    //jump to next map square, OR in x-direction, OR in y-direction
                    if (sideDistX < sideDistY) {
                        sideDistX += deltaDistX;
                        mapX += mapStepX;
                        sideWallHit = false;
                    } else {
                        sideDistY += deltaDistY;
                        mapY += mapStepY;
                        sideWallHit = true;
                    }

                    if (this.map.isOutsideMap(mapX, mapY))
                        break
                    color = this.map.getTile(mapX, mapY)
                    if (this.map.isWall(mapX, mapY))
                        break; // hit!
                }

                if (this.map.isOutsideMap(mapX, mapY))
                    continue

                let perpWallDist = 0
                let wallX = 0
                if (!sideWallHit) {
                    perpWallDist = Math.idiv(((mapX << fpx) - this.selfXFpx + (1 - mapStepX << fpx - 1)) << fpx, rayDirX)
                    wallX = this.selfYFpx + (perpWallDist * rayDirY >> fpx);
                } else {
                    perpWallDist = Math.idiv(((mapY << fpx) - this.selfYFpx + (1 - mapStepY << fpx - 1)) << fpx, rayDirY)
                    wallX = this.selfXFpx + (perpWallDist * rayDirX >> fpx);
                }
                wallX &= FPX_MAX

                // color = (color - 1) * 2
                // if (sideWallHit) color++

                const tex = this.textures[color]
                if (!tex)
                    continue

                let texX = (wallX * tex.width) >> fpx;
                // if ((!sideWallHit && rayDirX > 0) || (sideWallHit && rayDirY < 0))
                //     texX = tex.width - texX - 1;

                const lineHeight = (this.wallHeightInView / perpWallDist)
                const drawEnd = lineHeight * this.viewZPos / this.tilemapScaleSize / fpx_scale;
                const horizontBreak = 1 - this.viewZPos / this.tilemapScaleSize / fpx_scale / this._wallZScale;
                if (perpWallDist !== lastDist && (texX !== lastTexX || mapX !== lastMapX || mapY !== lastMapY)) {//neighbor line of tex share same parameters

                    drawStart = drawEnd - lineHeight * (this._wallZScale);
                    drawHeight = (Math.ceil(drawEnd) - Math.ceil(drawStart))
                    drawStart += (SH >> 1)

                    lastDist = perpWallDist
                    lastTexX = texX
                    lastMapX = mapX
                    lastMapY = mapY
                }
                //fix start&end points to avoid regmatic between lines


                //if (x < SWHalf)
                //    this.tempScreen.blitRow(x, drawStart, tex, texX, drawHeight)
                //else
                this.blitRowBreak(x, drawStart, SHHalf + drawEnd, tex, texX, tex.height * horizontBreak)

                this.dist[x] = perpWallDist

                // background 
                if (!this.ceilingMap) {
                    for (let y = 0; y < drawStart; y++) {
                        let backX = (backgroundOffset + x) % SW
                        let c = sc.background.image.getPixel(backX, y)
                        this.tempScreen.setPixel(x, y, c)
                    }
                }
            }
            //debug
            // info.setScore(control.millis()-ms)
            // this.tempScreen.print(backgroundOffset.toString(), 0,0,7 )
            // this.tempScreen.print([Math.roundWithPrecision(this._angle, 3)].join(), 20, 5)

            this.drawSprites()
        }

        drawSprites() {
            //debug
            // let msSprs=control.millis()
            /////////////////// sprites ///////////////////

            //for sprite
            const invDet = one2 / (this.planeX * this.dirYFpx - this.dirXFpx * this.planeY); //required for correct matrix multiplication

            this.sprites
                .filter((spr, i) => {
                    const spriteX = this.sprXFx8(spr) - this.xFpx // this.selfXFpx
                    const spriteY = this.sprYFx8(spr) - this.yFpx // this.selfYFpx
                    this.angleSelfToSpr[spr.id] = Math.atan2(spriteX, spriteY)
                    this.transformX[spr.id] = invDet * (this.dirYFpx * spriteX - this.dirXFpx * spriteY) >> fpx;
                    this.transformY[spr.id] = invDet * (-this.planeY * spriteX + this.planeX * spriteY) >> fpx; //this is actually the depth inside the screen, that what Z is in 3D
                    const angleInCamera = Math.atan2(this.transformX[spr.id] * this.fov, this.transformY[spr.id])
                    return angleInCamera > -this.cameraRangeAngle && angleInCamera < this.cameraRangeAngle //(this.transformY[spr.id] > 0
                }).sort((spr1, spr2) => {   // far to near
                    return (this.transformY[spr2.id] - this.transformY[spr1.id])
                }).forEach((spr, index) => {
                    //debug
                    // this.tempScreen.print([spr.id,Math.roundWithPrecision(angle[spr.id],3)].join(), 0, index * 10 + 10,9)
                    if (this.spriteBillboard[spr.id] === false) {
    this.drawFixedSprite(
        spr,
        this.transformX[spr.id],
        this.transformY[spr.id]
    )
} else {
    this.drawSprite(
        spr,
        index,
        this.transformX[spr.id],
        this.transformY[spr.id],
        this.angleSelfToSpr[spr.id]
    )
}
                })

            //debug
            // info.setLife(control.millis() - msSprs+1)
            //this.tempScreen.print([Math.roundWithPrecision(this._angle,3)].join(), 20,  0)

        }

        registerOnSpriteDirectionUpdate(handler: (spr: Sprite, dir: number) => void) {
            this.onSpriteDirectionUpdateHandler = handler
        }
    drawFixedSprite(
    spr: Sprite,
    transformX: number,
    transformY: number
) {
    const angle = this.spriteFixedAngle[spr.id] || 0

    const halfWidth =
        (spr._width as any as number) /
        this.tilemapScaleSize / 2

    const centerX = this.sprXFx8(spr)
    const centerY = this.sprYFx8(spr)

    const leftX = centerX - Math.cos(angle) * halfWidth
    const leftY = centerY - Math.sin(angle) * halfWidth

    const rightX = centerX + Math.cos(angle) * halfWidth
    const rightY = centerY + Math.sin(angle) * halfWidth
            const invDet = one2 /
        (this.planeX * this.dirYFpx - this.dirXFpx * this.planeY)

    // Left endpoint
    const leftRelX = leftX - this.xFpx
    const leftRelY = leftY - this.yFpx

    const leftTransformX =
        invDet * (this.dirYFpx * leftRelX - this.dirXFpx * leftRelY) >> fpx

    const leftTransformY =
        invDet * (-this.planeY * leftRelX + this.planeX * leftRelY) >> fpx

    // Right endpoint
    const rightRelX = rightX - this.xFpx
    const rightRelY = rightY - this.yFpx

    const rightTransformX =
        invDet * (this.dirYFpx * rightRelX - this.dirXFpx * rightRelY) >> fpx

    const rightTransformY =
        invDet * (-this.planeY * rightRelX + this.planeX * rightRelY) >> fpx

    // Avoid projection behind the camera
    if (leftTransformY <= 0 || rightTransformY <= 0) return

    // Screen coordinates
    const leftScreenX =
        SWHalf * (1 - leftTransformX / leftTransformY) - this.cameraOffsetX

    const rightScreenX =
        SWHalf * (1 - rightTransformX / rightTransformY) - this.cameraOffsetX
// Ordenar extremos de izquierda a derecha
let startX = leftScreenX
let endX = rightScreenX
let startDepth = leftTransformY
let endDepth = rightTransformY
let reverseTexture = false

if (startX > endX) {
    const tempX = startX
    startX = endX
    endX = tempX

    const tempDepth = startDepth
    startDepth = endDepth
    endDepth = tempDepth

    reverseTexture = true
}
const drawStartX = Math.max(0, Math.ceil(startX))
const drawEndX = Math.min(SW - 1, Math.floor(endX))

if (drawStartX > drawEndX) return
const screenWidth = endX - startX

if (screenWidth <= 0) return

for (let x = drawStartX; x <= drawEndX; x++) {
    const t = (x + 0.5 - startX) / screenWidth

    const invDepth =
        (1 - t) / startDepth + t / endDepth

    if (invDepth <= 0) continue

    const depth = 1 / invDepth

    if (this.dist[x] !== undefined && this.dist[x] <= depth) continue

    let textureU = (t / endDepth) / invDepth

    if (reverseTexture) {
        textureU = 1 - textureU
    }
    const texSpr = spr.image

const texX = Math.max(
    0,
    Math.min(texSpr.width - 1, Math.floor(textureU * texSpr.width))
)
const lineHeight = Math.idiv(this.wallHeightInView, depth)

const drawStart = SHHalf + (
    lineHeight *
    ((this.viewZPos - this.spriteMotionZ[spr.id].p - (spr._height as any as number)) / this.tilemapScaleSize)
    >> fpx
)

const spriteHeight =
    lineHeight * spr.height / this.tilemapScaleSize

if (spriteHeight <= 0) continue

helpers.imageBlit(
    this.tempScreen,
    x,
    drawStart,
    1,
    spriteHeight,
    texSpr,
    texX,
    0,
    1,
    texSpr.height,
    true,
    false
)
}
}
setSpriteBillboard(sprite: Sprite, enabled: boolean) {
    this.spriteBillboard[sprite.id] = enabled
}
setSpriteFixedAngle(sprite: Sprite, angle: number) {
    this.spriteFixedAngle[sprite.id] = angle * Math.PI / 180
}
setSpriteSolid(sprite: Sprite, solid: boolean) {
    this.spriteSolid[sprite.id] = solid
}
setSpriteCollisionSize(sprite: Sprite, width: number, height: number) {
    this.spriteCollisionWidth[sprite.id] = Math.max(1, width)
    this.spriteCollisionHeight[sprite.id] = Math.max(1, height)
}
        drawSprite(spr: Sprite, index: number, transformX: number, transformY: number, myAngle: number) {
            const spriteScreenX = Math.ceil((SWHalf) * (1 - transformX / transformY)) - this.cameraOffsetX;
            const spriteScreenHalfWidth = Math.idiv((spr._width as any as number) / this.tilemapScaleSize / 2 * this.wallWidthInView, transformY)  //origin: (texSpr.width / 2 << fpx) / transformY / this.fov / 3 * 2 * 4
            const spriteScreenLeft = spriteScreenX - spriteScreenHalfWidth
            const spriteScreenRight = spriteScreenX + spriteScreenHalfWidth

            //calculate drawing range in X direction
            //assume there is one range only
            let blitX = 0, blitWidth = 0
            for (let sprX = 0; sprX < SW; sprX++) {
                if (this.dist[sprX] > transformY) {
                    if (blitWidth == 0)
                        blitX = sprX
                    blitWidth++
                } else if (blitWidth > 0) {
                    if (blitX <= spriteScreenRight && blitX + blitWidth >= spriteScreenLeft)
                        break
                    else
                        blitX = 0, blitWidth = 0;
                }
            }
            // this.tempScreen.print([this.getxFx8(spr), this.getyFx8(spr)].join(), 0,index*10+10)
            const blitXSpr = Math.max(blitX, spriteScreenLeft)
            const blitWidthSpr = Math.min(blitX + blitWidth, spriteScreenRight) - blitXSpr
            if (blitWidthSpr <= 0)
                return

            const lineHeight = Math.idiv(this.wallHeightInView, transformY)
            const drawStart = SHHalf + (lineHeight * ((this.viewZPos - this.spriteMotionZ[spr.id].p - (spr._height as any as number)) / this.tilemapScaleSize) >> fpx)

            //for textures=image[][], abandoned
            //    const texSpr = spr.getTexture(Math.floor(((Math.atan2(spr.vxFx8, spr.vyFx8) - myAngle) / Math.PI / 2 + 2-.25) * spr.textures.length +.5) % spr.textures.length)
            //for deal in user code
            if (this.onSpriteDirectionUpdateHandler)
                this.onSpriteDirectionUpdateHandler(spr, ((Math.atan2(spr._vx as any as number, spr._vy as any as number) - myAngle) / Math.PI / 2 + 2 - .25))
            //for CharacterAnimation ext.
            //     const iTexture = Math.floor(((Math.atan2(spr._vx as any as number, spr._vy as any as number) - myAngle) / Math.PI / 2 + 2 - .25) * 4 + .5) % 4
            //     const characterAniDirs = [Predicate.MovingLeft,Predicate.MovingDown, Predicate.MovingRight, Predicate.MovingUp]
            //     character.setCharacterState(spr, character.rule(characterAniDirs[iTexture]))
            //for this.spriteAnimations
            const texSpr = !this.spriteAnimations[spr.id] ? spr.image : this.spriteAnimations[spr.id].getFrameByDir(((Math.atan2(spr._vx as any as number, spr._vy as any as number) - myAngle) / Math.PI / 2 + 2 - .25))

            const sprTexRatio = texSpr.width / spriteScreenHalfWidth / 2
            helpers.imageBlit(
                this.tempScreen,
                blitXSpr,
                drawStart,
                blitWidthSpr,
                lineHeight * spr.height / this.tilemapScaleSize,
                texSpr,
                (blitXSpr - (spriteScreenX - spriteScreenHalfWidth)) * sprTexRatio
                ,
                0,
                blitWidthSpr * sprTexRatio, texSpr.height, true, false)

            screen.fill(0)
            const fpx_div_transformy = Math.roundWithPrecision(transformY / 4 / fpx_scale, 2)
            const height = (SH / fpx_div_transformy)
            const blitXSaySrc = ((blitX - spriteScreenX) * fpx_div_transformy) + SWHalf
            const blitWidthSaySrc = (blitWidth * fpx_div_transformy)

            //sprite
            // screen.drawImage(texSpr, SWHalf-texSpr.width/2, SHHalf)
            //sayText
            const sayRender = this.sayRederers[spr.id]
            if (sayRender) {
                if (this.sayEndTimes[spr.id] && control.millis() > this.sayEndTimes[spr.id]) {
                    this.sayRederers[spr.id] = undefined
                } else {
                    this.tempSprite.x = SWHalf
                    this.tempSprite.y = SHHalf + 2
                    this.camera.drawOffsetX = 0
                    this.camera.drawOffsetY = 0
                    sayRender.draw(screen, this.camera, this.tempSprite)
                }
            }
            //particle
            const particle = this.spriteParticles[spr.id]
            if (particle) {
                if (particle.lifespan) {
                    //debug
                    // this.tempScreen.print([spr.id].join(), 0,index*10+10)
                    this.tempSprite.x = SWHalf
                    this.tempSprite.y = SHHalf + spr.height
                    this.camera.drawOffsetX = 0//spr.x-SWHalf
                    this.camera.drawOffsetY = 0//spr.y-SH
                    particle.__draw(this.camera)
                } else {
                    this.spriteParticles[spr.id] = undefined
                }
            }
            //update screen for this spr
            // const sayTransformY = 
            if (blitXSaySrc <= 0) { //imageBlit considers negative value as 0
                helpers.imageBlit(
                    this.tempScreen,
                    spriteScreenX - SWHalf / fpx_div_transformy, drawStart - height / 2, (blitWidthSaySrc + blitXSaySrc) / fpx_div_transformy, height,
                    screen,
                    0, 0, blitWidthSaySrc + blitXSaySrc, SH, true, false)
            } else {
                helpers.imageBlit(
                    this.tempScreen,
                    // blitX, drawStart - height / 2 , blitWidth, height,
                    blitX, drawStart - height / 2, blitWidth, height,
                    screen,
                    blitXSaySrc, 0, blitWidthSaySrc, SH,
                    true, false)
            }
        }
    }

    //%fixedinstance
    export const raycastingRender = new Render.RayCastingRender()
}
